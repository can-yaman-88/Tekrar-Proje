// The "Yayına al" button's way to the server: scripts/yayin-kur.sh and the sending step of deploy.yml,
// run as they are. What needs no server runs everywhere; the whole road (a real user, a real SSH
// server, a real key) runs only on GitHub's machine, because it creates a user on the computer.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const repo = join(dirname(fileURLToPath(import.meta.url)), '../..');
const setup = join(repo, 'scripts/yayin-kur.sh');
const workflow = readFileSync(join(repo, '.github/workflows/deploy.yml'), 'utf8');

/** A step's `run: |` block, as GitHub would run it. */
function stepScript(name) {
  const lines = workflow.split('\n');
  const from = lines.findIndex((line, at) => at > lines.indexOf(`      - name: ${name}`) && line === '        run: |');
  const body = [];
  for (const line of lines.slice(from + 1)) {
    if (line !== '' && !line.startsWith('          ')) break;
    body.push(line.slice(10));
  }
  return body.join('\n');
}
const sending = stepScript('Sunucuya gönder');

/** A folder with a built site in it, and whatever else the test puts beside it. */
function folder(extra = []) {
  const dir = mkdtempSync(join(tmpdir(), 'yayin-'));
  mkdirSync(join(dir, 'assets'));
  writeFileSync(join(dir, 'index.html'), 'eski');
  writeFileSync(join(dir, 'assets/eski.js'), 'eski');
  for (const name of extra) writeFileSync(join(dir, name), '');
  return dir;
}

test('projenin kendi klasörü, derlenmiş site olmayan klasör ve yanlış yol reddedilir', () => {
  const bin = mkdtempSync(join(tmpdir(), 'yayin-bin-'));
  // Says "root" to the script, so its checks run; nothing past them may be reached.
  writeFileSync(join(bin, 'id'), '#!/usr/bin/env bash\necho 0\n');
  chmodSync(join(bin, 'id'), 0o755);
  const refuse = (...args) => {
    const run = spawnSync('bash', [setup, ...args], { env: { ...process.env, PATH: `${bin}:${process.env.PATH}` }, encoding: 'utf8' });
    assert.equal(run.status, 1, run.stdout + run.stderr);
    return run.stderr;
  };
  const site = [folder(['.env']), folder(['package.json']), folder(['.git']), mkdtempSync(join(tmpdir(), 'yayin-bos-'))];
  try {
    for (const dir of site.slice(0, 3)) assert.match(refuse(dir), /projenin kendisi de duruyor/);
    assert.match(refuse(site[3]), /derlenmiş site yok/);
    assert.match(refuse('/boyle/bir/yer/yok'), /Böyle bir klasör yok/);
    assert.match(refuse('web/dist'), /Sitenin klasörünü yaz/);
  } finally {
    for (const dir of [...site, bin]) rmSync(dir, { recursive: true, force: true });
  }
});

test('gönderirken sunucuda dosya silinmez, index.html en son gider, sunucunun parmak izi aranır', () => {
  const dir = mkdtempSync(join(tmpdir(), 'yayin-gonder-'));
  try {
    mkdirSync(join(dir, 'bin'));
    writeFileSync(join(dir, 'bin/rsync'), `#!/usr/bin/env bash\nprintf '%s ' "$@" >> '${dir}/calls'; echo >> '${dir}/calls'\n`);
    chmodSync(join(dir, 'bin/rsync'), 0o755);
    const env = { ...process.env, HOME: dir, PATH: `${dir}/bin:${process.env.PATH}`, DEPLOY_HOST: '192.0.2.7', DEPLOY_USER: 'tekrar-yayin', DEPLOY_PORT: '2222', DEPLOY_SSH_KEY: 'k', DEPLOY_KNOWN_HOSTS: 'ssh-ed25519 AAAA\n192.0.2.7 ssh-rsa BBBB' };
    execFileSync('bash', ['-c', sending], { cwd: dir, env });
    const calls = readFileSync(join(dir, 'calls'), 'utf8').trim().split('\n');
    assert.equal(calls.length, 2);
    assert.match(calls[0], /--exclude=\/index\.html dist\/ tekrar-yayin@192\.0\.2\.7:\.\//);
    assert.match(calls[1], / dist\/index\.html tekrar-yayin@/);
    for (const call of calls) {
      assert.doesNotMatch(call, /--del/);
      assert.match(call, /StrictHostKeyChecking=yes/);
    }
    assert.equal(readFileSync(join(dir, '.ssh/yayin_bilinen'), 'utf8'), '[192.0.2.7]:2222 ssh-ed25519 AAAA\n192.0.2.7 ssh-rsa BBBB\n');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('sırlar yalnız "yayin" ortamından okunur: iki iş de onu bekler', () => {
  const jobs = workflow.slice(workflow.indexOf('\njobs:'));
  assert.equal(jobs.match(/^ {4}runs-on:/gm)?.length, jobs.match(/^ {4}environment: yayin$/gm)?.length);
  assert.match(workflow, /default: deneme/);
  // "hepsi": the site never goes before the database and the functions it was built for.
  assert.match(jobs, /needs: sunucu\n\s+if: \$\{\{ !cancelled\(\) .*needs\.sunucu\.result == 'success'/);
});

const RRSYNC = ['/usr/bin/rrsync', '/usr/local/bin/rrsync', '/usr/share/doc/rsync/scripts/rrsync'].some(existsSync);
const canTry = process.env.CI === 'true' && existsSync('/usr/sbin/sshd') && RRSYNC && spawnSync('sudo', ['-n', 'true']).status === 0;

test('baştan sona: kur, gönder, anahtar başka iş yapamaz, kaldır', { skip: canTry ? false : 'yalnız GitHub\'da (bilgisayara kullanıcı açar)' }, () => {
  const site = folder();
  const work = mkdtempSync(join(tmpdir(), 'yayin-is-'));
  execFileSync('sudo', ['chmod', '755', site]);
  const script = `
set -uo pipefail
say() { echo "$1=$2"; }
sudo mkdir -p /run/sshd; sudo /usr/sbin/sshd -p 2299 -o PidFile=${work}/sshd.pid; sleep 1
sudo bash '${setup}' '${site}' > ${work}/kur || { cat ${work}/kur; exit 1; }
export HOME=${work} DEPLOY_HOST=127.0.0.1 DEPLOY_USER=tekrar-yayin DEPLOY_PORT=2299
export DEPLOY_SSH_KEY="$(sed -n '/BEGIN OPENSSH/,/END OPENSSH/p' ${work}/kur)" DEPLOY_KNOWN_HOSTS="$(grep -m1 '^ssh-ed25519' ${work}/kur)"
mkdir -p ${work}/dist/assets; echo yeni > ${work}/dist/index.html; echo yeni > ${work}/dist/assets/yeni.js; cd ${work}
bash ${work}/gonder.sh > /dev/null; say gonder $?
say sayfa "$(cat '${site}/index.html')"; say dosyalar "$(ls '${site}/assets' | tr '\\n' ' ')"
S="ssh -i ${work}/.ssh/yayin -p 2299 -o BatchMode=yes -o UserKnownHostsFile=${work}/.ssh/yayin_bilinen"
$S tekrar-yayin@127.0.0.1 id > /dev/null 2>&1; say komut $?
rsync -e "$S" tekrar-yayin@127.0.0.1:./index.html ${work}/okunan 2> /dev/null; say oku $([[ -f ${work}/okunan ]] && echo oldu || echo olmadi)
rsync -e "$S" ${work}/dist/index.html tekrar-yayin@127.0.0.1:../kacak 2> /dev/null; say disari $([[ $? == 0 ]] && echo oldu || echo olmadi)
sudo bash '${setup}' --kaldir > /dev/null; say kaldir $?
bash ${work}/gonder.sh > /dev/null 2>&1; say sonra $?
id tekrar-yayin > /dev/null 2>&1; say kullanici $?
sudo kill "$(sudo cat ${work}/sshd.pid)"`;
  try {
    writeFileSync(join(work, 'gonder.sh'), sending);
    const run = spawnSync('bash', ['-c', script], { encoding: 'utf8' });
    const said = Object.fromEntries(run.stdout.trim().split('\n').map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1).trim()]));
    assert.deepEqual(said, { gonder: '0', sayfa: 'yeni', dosyalar: 'eski.js yeni.js', komut: '1', oku: 'olmadi', disari: 'olmadi', kaldir: '0', sonra: '1', kullanici: '1' }, run.stderr);
  } finally {
    for (const dir of [site, work]) execFileSync('sudo', ['rm', '-rf', dir]);
  }
});
