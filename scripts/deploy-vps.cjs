'use strict';

const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const { createHash } = require('node:crypto');
const { spawn, execFileSync } = require('node:child_process');
const readline = require('node:readline/promises');
const { pipeline } = require('node:stream/promises');
const { once } = require('node:events');
const root = path.resolve(__dirname, '..');
const settings = path.join(root, 'outputs', 'vps.json');

function validate({ target, sshPort, bind, port }) {
  if (!/^[a-zA-Z_][\w.-]*@[a-zA-Z0-9][a-zA-Z0-9.-]*$/.test(target))
    throw Error('Нужен адрес SSH в формате user@host без пароля.');
  if (!net.isIPv4(bind)) throw Error('Укажите IPv4 для публикации игры.');
  if (![port, sshPort].every(p => Number.isInteger(p) && p > 0 && p <= 65535) ||
      port < 1024 || port === sshPort) throw Error('Проверьте порты. Игровой порт от 1024 до 65535 должен отличаться от SSH.');
  return { target, sshPort, bind, port };
}

function manifest() {
  const serverFiles = new Set(['package.json','fleet-sites.json','road-directions.json',
    'building-entrances.json','settlement-population.json','service-anchors.json']);
  const paths = execFileSync('git', ['ls-files', '-z', '--', 'dist', '*.cjs', ...serverFiles],
    {cwd:root, encoding:'utf8', maxBuffer:8*1024*1024}).split('\0');
  const code = [], data = [];
  const hash = createHash('sha256');
  for (const file of paths) {
    if (!serverFiles.has(file) && !/^(?:[\w.-]+\.cjs|dist\/[\w.-]+\.(?:css|html|js|mp3|webp|json))$/.test(file)) continue;
    const full = path.join(root, file);
    const stat = fs.lstatSync(full);
    if (!stat.isFile()) throw Error('Ожидался обычный файл ' + file);
    if (file.startsWith('dist/') && (file.endsWith('.json') || file.endsWith('.webp') || stat.size > 1048576)) {
      hash.update(file + '\0' + stat.size + '\0').update(fs.readFileSync(full));
      data.push(file);
    } else code.push(file);
  }
  if (![...serverFiles].every(f=>code.includes(f)) || !code.includes('serve-lan.cjs') || !code.includes('dist/index.html') || !data.length)
    throw Error('Не найдены файлы игры. Запускайте из рабочего репозитория Git.');
  return { code, data, digest:hash.digest('hex') };
}

function archive(list) {
  const tar = spawn('tar', ['-czf','-','-T','-'], { cwd:root, stdio:['pipe','pipe','inherit'] });
  const done = once(tar, 'close').then(([status]) => {
    if (status !== 0) throw Error('Не удалось упаковать игру.');
  });
  tar.stdin.on('error', () => {});
  tar.stdin.end(list.join('\n') + '\n');
  return {stream:tar.stdout, done};
}

async function deploy(options, files, action) {
  const {target,sshPort,bind,port} = validate(options);
  if (!['deploy','status','stop'].includes(action)) throw Error('Неизвестная команда.');
  const script = fs.readFileSync(path.join(__dirname,'vps.sh'),'utf8').replace(/\r/g,'');
  const command = "bash -c '" + script.replaceAll("'", "'\\''") + "' gta7mp " +
    [action,bind,port,files?.digest || '-'].join(' ');
  const ssh = spawn('ssh', ['-T','-o','ServerAliveInterval=20','-p',String(sshPort),target,command],
    {stdio:['pipe','pipe','inherit']});
  const exit = new Promise(resolve => {
    ssh.once('error',error=>{console.error(error.message);resolve(-1);});
    ssh.once('close',resolve);
  });
  ssh.stdin.on('error',()=>{});
  let sent = false;
  if (!files) ssh.stdin.end();
  const lines = readline.createInterface({input:ssh.stdout});
  try {
    for await (const line of lines) {
      if (files && !sent && ['GTA7_UPLOAD full','GTA7_UPLOAD code'].includes(line)) {
        sent = true;
        const full = line.endsWith('full');
        console.log(full ? 'Передаю код и карту…' : 'Карта совпадает. Передаю обновление кода и ресурсов…');
        const {stream,done} = archive(full ? files.code.concat(files.data) : files.code);
        let bytes = 0, progress = 0;
        stream.on('data', chunk => {
          bytes += chunk.length;
          if (bytes - progress >= 10 * 1024 * 1024) {
            progress = bytes;
            console.log('Передано ' + Math.floor(bytes / 1048576) + ' МиБ…');
          }
        });
        await Promise.all([done,pipeline(stream,ssh.stdin)]);
        console.log('Архив отправлен. Размер ' + (bytes / 1048576).toFixed(1) + ' МиБ.');
      } else console.log(line);
    }
    const status = await exit;
    if (status !== 0 || (files && !sent)) throw Error('Операция не завершена. Проверьте сообщения SSH и Docker выше.');
  } finally { lines.close(); ssh.stdin.end(); }
}

async function main() {
  const saved = fs.existsSync(settings) ? JSON.parse(fs.readFileSync(settings,'utf8')) : {};
  const ui = readline.createInterface({input:process.stdin,output:process.stdout});
  async function ask(label, value) {
    return (await ui.question(label + (value ? ' ['+value+']' : '') + ' > ')).trim() || value;
  }
  let options, action;
  try {
    console.log('GTA 7 MP · Linux VPS с Docker. Пароль вводите только в запросе SSH.');
    const target = await ask('SSH, например root@server.example',saved.target);
    const sshPort = Number(await ask('Порт SSH',saved.sshPort || 22));
    action = ({1:'deploy',2:'status',3:'stop'})[await ask('1 — установить/обновить, 2 — состояние, 3 — остановить игру','1')];
    if (!action) throw Error('Неизвестная команда.');
    const sameServer = saved.target === target && saved.sshPort === sshPort;
    let bind = sameServer ? saved.bind : '127.0.0.1', port = sameServer ? saved.port : 18080;
    if (action === 'deploy') {
      console.log('127.0.0.1 — только сервер и прокси. Внутренний IP сервера — для выбранной сети.');
      console.log('0.0.0.0 — публичный HTTP на всех интерфейсах. Публикация Docker может обходить UFW.');
      bind = await ask('IPv4 сервера для игры',bind);
      port = Number(await ask('Порт игры',port));
    }
    options = validate({target,sshPort,bind,port});
  } finally { ui.close(); }
  if (action === 'deploy') {
    console.log('Проверяю файлы игры…');
    execFileSync('tar',['--version'],{stdio:'ignore'});
  }
  await deploy(options,action==='deploy' ? manifest() : null,action);
  if (action === 'deploy') {
    fs.mkdirSync(path.dirname(settings),{recursive:true});
    fs.writeFileSync(settings,JSON.stringify(options,null,2));
    console.log('Игра доступна на сервере по адресу http://' +
      (options.bind==='0.0.0.0' ? options.target.split('@')[1] : options.bind) + ':' + options.port + '/');
    if(options.bind==='127.0.0.1') console.log('Этот адрес локален для VPS. Для доступа извне нужен прокси или SSH-туннель.');
  }
}
module.exports = {manifest, archive, validate};
if (require.main === module) main().catch(error=>{console.error(error.message);process.exitCode=1;});
