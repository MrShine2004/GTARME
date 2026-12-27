'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {spawn,execFileSync}=require('node:child_process');
const {pipeline}=require('node:stream/promises');
const {once}=require('node:events');
const {manifest,archive,validate}=require('../scripts/deploy-vps.cjs');
const root=path.resolve(__dirname,'..');

test('VPS parameters cannot become flags or remote shell commands',()=>{
  const base={target:'root@vps.example',sshPort:22,port:18080,bind:'127.0.0.1'};
  assert.deepEqual(validate(base),base);
  for(const change of [{target:'-oProxyCommand=x'},{target:'root@host;cmd'},{bind:'0.0.0.0;ls'},
    {sshPort:0},{port:22},{port:65536},{sshPort:18080}]) assert.throws(()=>validate({...base,...change}));
});

test('VPS update archive runs multiplayer using only cached map files', {timeout:300000},async t=>{
  const {code,data}=manifest();
  for(const f of [...code,...data]) assert(!/^(?:\.env|outputs|scripts|tests|checkpoints|\.git)/.test(f));
  const folder=path.join(root,'outputs');
  fs.mkdirSync(folder,{recursive:true});
  const dir=fs.mkdtempSync(path.join(folder,'deploy-test-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true,maxRetries:4,retryDelay:200}));
  const tar=spawn('tar',['-xzf','-','-C',dir],{stdio:['pipe','ignore','inherit']});
  const extracted=once(tar,'close');
  const {stream,done}=archive(code);
  await Promise.all([done,pipeline(stream,tar.stdin)]);
  assert.equal((await extracted)[0],0);
  for (const file of data) {
    const source=path.join(root,file), destination=path.join(dir,file);
    // Sandboxed Windows checkouts may allow reads but prohibit new hard links.
    try {
      fs.linkSync(source,destination);
    } catch (error) {
      if (!['EPERM','ENOTSUP','EXDEV'].includes(error.code)) throw error;
      fs.copyFileSync(source,destination,fs.constants.COPYFILE_EXCL);
    }
  }
  assert.equal(fs.existsSync(path.join(dir,'.env')),false);
  fs.mkdirSync(path.join(dir,'tests'));
  fs.copyFileSync(path.join(root,'tests/server.test.cjs'),path.join(dir,'tests/server.test.cjs'));
  const env = {...process.env}; delete env.NODE_TEST_CONTEXT;
  const report=execFileSync(process.execPath,['--test','tests/server.test.cjs'],{cwd:dir,env,encoding:'utf8',timeout:150000});
  console.log(report);
  assert.match(report,/Node routes, shared vehicles/);
});
