// Builds what is offered for download, for the system it runs on: npm run release
// Windows: an installer and a portable zip. macOS: a disk image for Apple silicon and Intel.
// Linux: a package for Debian and Ubuntu, for the kind of processor it is built on.
// All of them contain the license texts of everything that is built in.
// The result is in target/publish/files. Nothing is uploaded.
import { execFileSync, execSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, relative, resolve } from 'node:path';

const MAC = process.platform === 'darwin', LINUX = process.platform === 'linux';
const TARGETS = MAC ? ['aarch64-apple-darwin', 'x86_64-apple-darwin']
  : { 'win32 x64': ['x86_64-pc-windows-msvc'], 'linux x64': ['x86_64-unknown-linux-gnu'], 'linux arm64': ['aarch64-unknown-linux-gnu'] }[`${process.platform} ${process.arch}`];
if (!TARGETS) throw new Error('This builds the files for Windows on x64, for macOS or for Linux on x64 or ARM, and has to run there.');
const root = resolve(import.meta.dirname, '..');
const work = join(root, 'target', 'publish'), licenses = join(work, 'licenses'), files = join(work, 'files');
const built = MAC ? join(work, 'universal-apple-darwin', 'release') : join(work, 'release'), bundles = join(built, 'bundle', MAC ? 'dmg' : LINUX ? 'deb' : 'nsis');
const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
const run = (program, args, options = {}) => execFileSync(program, args, { cwd: root, encoding: 'utf8', maxBuffer: 1e9, ...options });
const NAMED = /^(licen[cs]e|copying|notice|unlicense|copyright)([-_.]|$)/i;

/** The license texts in a folder; `deep` also looks at the C code that some packages bring along. */
const textsIn = (folder, deep = false) => readdirSync(folder, { recursive: deep, withFileTypes: true })
  .filter(entry => entry.isFile() && NAMED.test(entry.name)).map(entry => join(entry.parentPath, entry.name)).sort()
  .map(path => ({ name: relative(folder, path).replaceAll('\\', '/'), text: readFileSync(path, 'utf8').replaceAll('\r', '').trim() }));
/** For packages that name their license but don't include its text. */
const kept = name => { const text = readFileSync(join(root, 'scripts', 'license-texts', `${name}.txt`), 'utf8').trim(); return [{ name: 'license', text }]; };
/** The packages for Apple's systems come from one repository, which has their texts. */
const keptForApple = license => ['MIT', 'Zlib', 'Apache-2.0'].filter(name => license.split(' OR ').includes(name)).flatMap(name => kept(`objc2-${name.split('-')[0].toLowerCase()}`));
const FOR_APPLE = 'https://github.com/madsmtm/objc2';

function rustPackages() {
  const { packages } = JSON.parse(run('cargo', ['metadata', '--format-version', '1', '--locked', ...TARGETS.flatMap(target => ['--filter-platform', target])]));
  const used = new Set(run('cargo', ['tree', '-p', 'change-watcher', '--locked', ...TARGETS.flatMap(target => ['--target', target]), '-e', 'normal,no-proc-macro', '--prefix', 'none', '--format', '{p}'])
    .split('\n').filter(Boolean).map(line => line.split(' ').slice(0, 2).join(' ')));
  return packages.filter(({ name, version, source }) => source && used.has(`${name} v${version}`)).map(({ name, version, license, repository, manifest_path }) => {
    const texts = textsIn(dirname(manifest_path), name.endsWith('-sys') && !name.startsWith('windows'));
    if (name === 'webview2-com-sys') return { name, version, license, texts: [...kept('webview2-com'), ...kept('webview2-loader')] };
    return { name, version, license, texts: texts.length ? texts : repository === FOR_APPLE ? keptForApple(license) : kept(name) };
  });
}

function webPackages() {
  const paths = execSync('npm ls --omit=dev --all --parseable', { cwd: root, encoding: 'utf8' }).split('\n').map(line => line.trim()).filter(line => line.includes('node_modules'));
  return paths.map(path => {
    const { name, version, license } = JSON.parse(readFileSync(join(path, 'package.json'), 'utf8'));
    return { name, version, license, texts: textsIn(path) };
  }).filter(({ name }) => name !== 'typescript'); // only named as a peer, for its types
}

function collectLicenses() {
  const packages = [...rustPackages(), ...webPackages()];
  const missing = packages.filter(({ texts }) => !texts.length).map(({ name }) => name);
  if (missing.length) throw new Error(`No license text for: ${missing.join(', ')}`);
  // Many packages have the same text; it is printed once, below all their names.
  const users = new Map();
  for (const { name, version, texts } of packages) for (const { name: file, text } of texts) users.set(text, [...(users.get(text) ?? []), `${name} ${version} (${file})`]);
  const line = '='.repeat(78);
  writeFileSync(join(licenses, 'THIRD-PARTY-LICENSES.txt'), [
    'Change Watcher is built with the packages listed here. Where a package offers a choice', 'of licenses, all of them are included. The Rust standard library has a file of its', MAC || LINUX ? 'own beside this one.' : 'own beside this one, and the installer was made with NSIS (https://nsis.sourceforge.io).', '',
    ...packages.map(({ name, version, license }) => `${name} ${version}: ${license}`), '',
    ...[...users].flatMap(([text, names]) => [line, ...names, line, '', text, '']),
  ].join('\n'));
  cpSync(join(run('rustc', ['--print', 'sysroot']).trim(), 'share', 'doc', 'rust', 'COPYRIGHT-library.html'), join(licenses, 'RUST-STANDARD-LIBRARY.html'));
  cpSync(join(root, 'LICENSE'), join(licenses, 'LICENSE.txt'));
  console.log(`License texts of ${packages.length} packages collected.`);
}

/** Compilers write source paths into programs. With these settings they are the same on every computer. */
function neutralPaths() {
  const cargo = process.env.CARGO_HOME ?? join(homedir(), '.cargo');
  return {
    CARGO_ENCODED_RUSTFLAGS: [[homedir(), '/home'], [cargo, '/cargo'], [root, '/change-watcher']].map(([path, name]) => `--remap-path-prefix=${path}=${name}`).join('\x1f'),
    // For the C code of libgit2; quoted, because the path may contain spaces.
    CC_SHELL_ESCAPED_FLAGS: '1',
    ...(MAC || LINUX ? { CFLAGS: `"-ffile-prefix-map=${cargo}=/cargo"` } : { CFLAGS_x86_64_pc_windows_msvc: `"/d1trimfile:${cargo}\\"`.replaceAll('\\', '\\\\') }),
  };
}

function checkPaths(program) {
  const text = readFileSync(program).toString('latin1').replaceAll('\0', '').toLowerCase();
  if (text.includes(homedir().toLowerCase())) throw new Error(`${program} contains the path of your user folder.`);
}

// Emptied first, so that nothing from an earlier build is taken for a new file.
for (const folder of [licenses, files, bundles]) { rmSync(folder, { recursive: true, force: true }); mkdirSync(folder, { recursive: true }); }
collectLicenses();
const resources = Object.fromEntries(readdirSync(licenses).map(name => [`../target/publish/licenses/${name}`, `licenses/${name}`]));
const build = (bundle, ...options) => run(process.execPath, [join(root, 'node_modules', '@tauri-apps', 'cli', 'tauri.js'), 'build', '--bundles', bundle, ...options, '--config', JSON.stringify({ bundle: { resources } })],
  { stdio: 'inherit', env: { ...process.env, CARGO_TARGET_DIR: work, ...neutralPaths() } });
if (MAC) forMac(); else if (LINUX) forLinux(); else forWindows();
console.log(readdirSync(files).map(name => join('target', 'publish', 'files', name)).join('\n'));

function forWindows() {
  build('nsis');
  checkPaths(join(built, 'change-watcher.exe'));
  const [setup] = readdirSync(bundles).filter(name => name.endsWith('-setup.exe'));
  cpSync(join(bundles, setup), join(files, `change-watcher-${version}-windows-x64-setup.exe`));

  const portable = join(work, 'portable'), folder = join(portable, 'Change Watcher');
  rmSync(portable, { recursive: true, force: true }); mkdirSync(folder, { recursive: true });
  cpSync(join(built, 'change-watcher.exe'), join(folder, 'Change Watcher.exe')); cpSync(licenses, join(folder, 'licenses'), { recursive: true });
  // The tar of Windows also writes zip files.
  run(join(process.env.SystemRoot, 'System32', 'tar.exe'), ['-a', '-c', '-f', join(files, `change-watcher-${version}-windows-x64-portable.zip`), '-C', portable, basename(folder)]);
}

/** Both kinds of processor need their part of Rust: rustup target add aarch64-apple-darwin x86_64-apple-darwin */
function forMac() {
  // With CI set, Finder is not asked to arrange the window of the disk image.
  process.env.CI = 'true';
  build('app,dmg', '--target', 'universal-apple-darwin');
  const app = join(built, 'bundle', 'macos', 'Change Watcher.app'), program = join(app, 'Contents', 'MacOS', 'change-watcher');
  checkPaths(program);
  // A downloaded app with a broken signature is refused as damaged.
  run('codesign', ['--verify', '--deep', '--strict', app]);
  const kinds = run('lipo', ['-archs', program]).trim().split(' ');
  for (const kind of ['arm64', 'x86_64']) if (!kinds.includes(kind)) throw new Error(`The program has no part for ${kind}.`);
  const [image] = readdirSync(bundles).filter(name => name.endsWith('.dmg'));
  cpSync(join(bundles, image), join(files, `change-watcher-${version}-macos-universal.dmg`));
}

/** Runs on the system it was built on and newer ones, so an older Ubuntu is the better place to build it. */
function forLinux() {
  build('deb');
  checkPaths(join(built, 'change-watcher'));
  const [debian] = readdirSync(bundles).filter(name => name.endsWith('.deb'));
  cpSync(join(bundles, debian), join(files, `change-watcher-${version}-linux-${process.arch}.deb`));
}
