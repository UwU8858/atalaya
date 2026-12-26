// E5, the allowed folders: what may be opened and, above all, what may not. Real folders and links in a temporary tree.
import assert from 'node:assert/strict';
import { mkdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { buildOpenArgs, idFromOutput, isNotTrusted, OpenArgumentError, TASK_MAX_CHARS, validName, validTask } from '../src/actions/args.ts';
import { AllowedFolders, FolderConfigError, folderId } from '../src/actions/folders.ts';
import { tempDir } from './helpers/hooks.ts';

const ZERO_WIDTH = String.fromCharCode(0x200b);

let tree = '';
let home = '';
let allowed = '';
let outside = '';
let folders: AllowedFolders;
let id = '';

beforeEach(() => {
  tree = realpathSync(tempDir('folders'));
  home = path.join(tree, 'home', 'me');
  allowed = path.join(tree, 'work', 'allowed');
  outside = path.join(tree, 'work', 'outside');
  for (const dir of [home, path.join(allowed, 'sub', 'ok'), path.join(allowed, 'a b', 'c'), outside]) mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(allowed, 'a-file'), 'x');
  symlinkSync(outside, path.join(allowed, 'link-out'));
  symlinkSync(home, path.join(allowed, 'link-home'));
  symlinkSync(path.join(allowed, 'sub', 'ok'), path.join(allowed, 'link-in'));
  symlinkSync(path.join(allowed, 'sub'), path.join(allowed, 'sub', 'ok', 'up-then-out'));
  folders = new AllowedFolders([allowed], home);
  id = folders.list()[0]?.id ?? '';
});
afterEach(() => {
  rmSync(tree, { recursive: true, force: true });
});

function refused(subfolder: unknown, folderIdValue: unknown = id): string {
  const result = folders.resolve(folderIdValue, subfolder);
  if (result.ok) assert.fail(`${JSON.stringify(subfolder)} must be refused`);
  return result.code;
}

describe('the allowed list', () => {
  it('lists each folder once, by real path, with an opaque id', () => {
    const twice = new AllowedFolders([allowed, allowed, path.join(allowed, 'sub', '..')], home);
    assert.equal(twice.count, 1);
    assert.equal(twice.list()[0]?.id, folderId(allowed));
    assert.match(id, /^[0-9a-f]{16}$/);
    assert.equal(twice.list()[0]?.name, 'allowed');
  });

  it('refuses at start: $HOME, a folder that contains $HOME, the disk root, links to those, relative paths, files and missing folders', () => {
    const linkToHome = path.join(tree, 'work', 'linkhome');
    symlinkSync(home, linkToHome);
    const linkToParent = path.join(tree, 'work', 'linkparent');
    symlinkSync(path.dirname(home), linkToParent);
    for (const bad of [home, path.dirname(home), path.join(tree, 'home'), tree, '/', linkToHome, linkToParent, 'relative/dir', '', path.join(allowed, 'a-file'), path.join(tree, 'nope')]) {
      assert.throws(() => new AllowedFolders([bad], home), FolderConfigError, bad);
    }
  });

  it('a folder inside $HOME is fine: only $HOME itself and its parents are not', () => {
    const inside = path.join(home, 'projects', 'one');
    mkdirSync(inside, { recursive: true });
    assert.equal(new AllowedFolders([inside], home).count, 1);
  });

  it('with no folders, nothing can be opened', () => {
    const none = new AllowedFolders([], home);
    assert.equal(none.count, 0);
    assert.equal(none.resolve(id, '').ok, false);
  });
});

describe('resolving a folder to open in', () => {
  it('the allowed folder itself, and a sub-folder, resolve to their real path', () => {
    for (const sub of [undefined, null, '']) {
      const root = folders.resolve(id, sub);
      assert.ok(root.ok && root.cwd === allowed);
    }
    const sub = folders.resolve(id, 'sub/ok');
    assert.ok(sub.ok && sub.cwd === path.join(allowed, 'sub', 'ok'));
    const spaced = folders.resolve(id, 'a b/c');
    assert.ok(spaced.ok && spaced.cwd === path.join(allowed, 'a b', 'c'));
  });

  it('a link that stays inside is fine, and what is used is the REAL path', () => {
    const result = folders.resolve(id, 'link-in');
    assert.ok(result.ok && result.cwd === path.join(allowed, 'sub', 'ok'));
  });

  it('a folder whose NAME starts with two dots is a folder like any other, not a way out', () => {
    mkdirSync(path.join(allowed, '..x', '...deep'), { recursive: true });
    const hit = folders.resolve(id, '..x');
    assert.equal(hit.ok && hit.cwd, path.join(allowed, '..x'));
    const deep = folders.resolve(id, '..x/...deep');
    assert.equal(deep.ok && deep.cwd, path.join(allowed, '..x', '...deep'));
  });
  it('rejects ".." in every shape', () => {
    for (const sub of ['..', '../outside', 'sub/..', 'sub/../..', 'sub/../../outside', 'sub/ok/../../..', '../allowed', '..%2foutside', '....//', '.', './sub', 'sub/./ok', 'sub//ok', 'sub/', '/sub']) {
      const code = refused(sub);
      assert.ok(['bad_subfolder', 'folder_missing'].includes(code), `${sub}: ${code}`);
    }
    assert.equal(refused('..'), 'bad_subfolder');
    assert.equal(refused('sub/../..'), 'bad_subfolder');
  });

  it('rejects a link that leads out of the allowed folder, directly or after a hop', () => {
    assert.equal(refused('link-out'), 'outside_allowed_folder');
    assert.equal(refused('link-out/'), 'bad_subfolder');
    const hop = path.join(allowed, 'sub', 'hop');
    symlinkSync(path.join(allowed, 'link-out'), hop);
    assert.equal(refused('sub/hop'), 'outside_allowed_folder');
  });

  it('rejects a link to $HOME', () => {
    assert.equal(refused('link-home'), 'outside_allowed_folder');
  });

  it('rejects absolute paths, backslashes, control characters and absurd shapes', () => {
    const long = 'x'.repeat(101);
    for (const sub of ['/etc', '/', `${allowed}/sub`, home, 'sub\\ok', 'sub\u0000ok', 'sub\nok', 'sub\tok', long, 'a/a/a/a/a/a/a/a/a/a/a', 'x'.repeat(301), 5, {}, ['sub'], true]) {
      assert.equal(refused(sub), 'bad_subfolder', JSON.stringify(sub));
    }
  });

  it('a missing folder, and a file, are not folders', () => {
    assert.equal(refused('nope'), 'folder_missing');
    assert.equal(refused('a-file'), 'folder_missing');
  });

  it('only ids from the list work: unknown, malformed, a path instead of an id, a hash of $HOME', () => {
    assert.equal(refused('', '0123456789abcdef'), 'folder_not_allowed');
    assert.equal(refused('', folderId(home)), 'folder_not_allowed');
    assert.equal(refused('', folderId(outside)), 'folder_not_allowed');
    assert.equal(folders.resolve(undefined, '').ok, false);
    for (const bad of [allowed, home, '', 'ABCDEF0123456789', 'abc', null, 7, {}, `${id}0`]) assert.equal(refused('', bad), 'bad_folder', JSON.stringify(bad));
  });

  it('notices when the allowed folder was swapped for a link elsewhere after start', () => {
    rmSync(allowed, { recursive: true });
    symlinkSync(outside, allowed);
    assert.equal(refused(''), 'folder_changed');
  });

  it('a link made AFTER start is still judged by its real path', () => {
    symlinkSync(outside, path.join(allowed, 'sub', 'late'));
    assert.equal(refused('sub/late'), 'outside_allowed_folder');
    assert.ok(folders.resolve(id, 'sub').ok);
  });
});

describe('the command line given to claude', () => {
  it('is exactly: --bg, a name, default permission mode, then -- and the task with its prefix', () => {
    assert.deepEqual(buildOpenArgs('docs-fix', 'Update the README'), ['--bg', '-n', 'docs-fix', '--permission-mode', 'default', '--', 'Task: Update the README']);
  });

  it('never carries a permission skip, another mode, settings or the folder', () => {
    const text = buildOpenArgs('a', 'b').join(' ');
    assert.doesNotMatch(text, /bypass|dangerously|--settings|acceptEdits|--add-dir|--cwd|auto/);
  });

  it('accepts names of lower case letters, digits and hyphens only', () => {
    for (const good of ['a', 'docs-fix', 'a1', '0abc', 'x'.repeat(40)]) assert.equal(validName(good), good);
    for (const bad of ['', 'A', '-x', '--help', '--permission-mode=bypass', 'a b', 'a;b', 'a&b', '$(x)', '`x`', '../x', 'x/y', 'x\n', 'ñ', 'x'.repeat(41), 'a_b', 5, null, undefined]) {
      assert.throws(() => validName(bad), (error: unknown) => error instanceof OpenArgumentError && error.code === 'bad_name', String(bad));
    }
  });

  it('the task keeps its words, loses control and invisible characters, and is never read as an option', () => {
    assert.equal(validTask(`  Fix the \u0007bug${ZERO_WIDTH} now  `), 'Fix the bug now');
    assert.equal(validTask('line one\nline two'), 'line one\nline two');
    const args = buildOpenArgs('x', '--dangerously-skip-permissions');
    assert.equal(args.at(-2), '--');
    assert.equal(args.at(-1), 'Task: --dangerously-skip-permissions');
    assert.equal(args.filter((a) => a === '--').length, 1);
  });

  it('refuses an empty task, a task of only control characters, a task that is too long and a task that is not text', () => {
    for (const bad of ['', '   ', `\u0007${ZERO_WIDTH}`, 'x'.repeat(TASK_MAX_CHARS + 1), 5, null, undefined, {}]) {
      assert.throws(() => validTask(bad), (error: unknown) => error instanceof OpenArgumentError && error.code === 'bad_task', JSON.stringify(bad));
    }
    assert.equal(validTask('x'.repeat(TASK_MAX_CHARS)).length, TASK_MAX_CHARS);
  });

  it('reads the id claude prints and the "not trusted" message', () => {
    assert.equal(idFromOutput('backgrounded · eb44a402 · my-task\nattach with claude attach eb44a402'), 'eb44a402');
    assert.equal(idFromOutput('something else'), null);
    assert.equal(idFromOutput('backgrounded · XYZ12345 · x'), null);
    assert.equal(isNotTrusted('Error: Workspace not trusted. Run claude here first.'), true);
    assert.equal(isNotTrusted('all good'), false);
  });
});
