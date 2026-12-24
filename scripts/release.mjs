// Builds what is offered for download on Windows: npm run release
// An installer and a portable zip, both with the license texts of everything that is built in.
// The result is in target/publish/files. Nothing is uploaded.
import { execFileSync, execSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, relative, resolve } from 'node:path';

const TARGET = 'x86_64-pc-windows-msvc';
if (process.platform !== 'win32' || process.arch !== 'x64') throw new Error('This builds the files for Windows on x64 and has to run there.');
const root = resolve(import.meta.dirname, '..');
const work = join(root, 'target', 'publish'), licenses = join(work, 'licenses'), files = join(work, 'files'), bundles = join(work, 'release', 'bundle', 'nsis');
const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
const run = (program, args, options = {}) => execFileSync(program, args, { cwd: root, encoding: 'utf8', maxBuffer: 1e9, ...options });
const NAMED = /^(licen[cs]e|copying|notice|unlicense|copyright)([-_.]|$)/i;

/** The license texts in a folder; `deep` also looks at the C code that some packages bring along. */
const textsIn = (folder, deep = false) => readdirSync(folder, { recursive: deep, withFileTypes: true })
  .filter(entry => entry.isFile() && NAMED.test(entry.name)).map(entry => join(entry.parentPath, entry.name)).sort()
  .map(path => ({ name: relative(folder, path).replaceAll('\\', '/'), text: readFileSync(path, 'utf8').replaceAll('\r', '').trim() }));
/** For packages that name their license but don't include its text. */
const kept = name => { const text = readFileSync(join(root, 'scripts', 'license-texts', `${name}.txt`), 'utf8').trim(); return [{ name: 'license', text }]; };

function rustPackages() {
  const { packages } = JSON.parse(run('cargo', ['metadata', '--format-version', '1', '--locked', '--filter-platform', TARGET]));
  const used = new Set(run('cargo', ['tree', '-p', 'change-watcher', '--locked', '--target', TARGET, '-e', 'normal,no-proc-macro', '--prefix', 'none', '--format', '{p}'])
    .split('\n').filter(Boolean).map(line => line.split(' ').slice(0, 2).join(' ')));
  return packages.filter(({ name, version, source }) => source && used.has(`${name} v${version}`)).map(({ name, version, license, manifest_path }) => {
    const texts = textsIn(dirname(manifest_path), name.endsWith('-sys') && !name.startsWith('windows'));
    if (name === 'webview2-com-sys') return { name, version, license, texts: [...kept('webview2-com'), ...kept('webview2-loader')] };
    return { name, version, license, texts: texts.length ? texts : kept(name) };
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
    'Change Watcher is built with the packages listed here. Where a package offers a choice', 'of licenses, all of them are included. The Rust standard library has a file of its', 'own beside this one, and the installer was made with NSIS (https://nsis.sourceforge.io).', '',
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
    CFLAGS_x86_64_pc_windows_msvc: `"/d1trimfile:${cargo}\\"`.replaceAll('\\', '\\\\'),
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
run(process.execPath, [join(root, 'node_modules', '@tauri-apps', 'cli', 'tauri.js'), 'build', '--bundles', 'nsis', '--config', JSON.stringify({ bundle: { resources } })],
  { stdio: 'inherit', env: { ...process.env, CARGO_TARGET_DIR: work, ...neutralPaths() } });
checkPaths(join(work, 'release', 'change-watcher.exe'));

const [setup] = readdirSync(bundles).filter(name => name.endsWith('-setup.exe'));
cpSync(join(bundles, setup), join(files, `change-watcher-${version}-windows-x64-setup.exe`));

const portable = join(work, 'portable'), folder = join(portable, 'Change Watcher');
rmSync(portable, { recursive: true, force: true }); mkdirSync(folder, { recursive: true });
cpSync(join(work, 'release', 'change-watcher.exe'), join(folder, 'Change Watcher.exe')); cpSync(licenses, join(folder, 'licenses'), { recursive: true });
// The tar of Windows also writes zip files.
run(join(process.env.SystemRoot, 'System32', 'tar.exe'), ['-a', '-c', '-f', join(files, `change-watcher-${version}-windows-x64-portable.zip`), '-C', portable, basename(folder)]);
console.log(readdirSync(files).map(name => join('target', 'publish', 'files', name)).join('\n'));
