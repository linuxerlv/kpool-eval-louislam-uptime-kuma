const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),vm=require('node:vm');
const {DatabaseSync}=require('node:sqlite');

const {JSDOM}=require('jsdom');
const ts=require('typescript');
const dom=new JSDOM('<html><body></body></html>',{url:'http://localhost/',pretendToBeVisual:true});
for(const k of ['window','document','Element','SVGElement','HTMLElement','Event','requestAnimationFrame'])global[k]=dom.window[k];
const Vue=require('vue/dist/vue.cjs.js');
const {parse}=require('@vue/compiler-sfc');
const rows=[];
function source(rel,sha) {
 const b=fs.readFileSync(path.join(process.env.GRADE_SOURCE,rel));

 return b.toString();
}
function load(src,deps){
 const module={exports:{}};
 vm.runInThisContext('(function(require,module,exports){'+src+'\n})')(name=>{
  if(!(name in deps))throw Error('unexpected import '+name);
  return deps[name];
 },module,module.exports);
 return module.exports;
}
const db=new DatabaseSync(':memory:');
db.exec('CREATE TABLE maintenance(title TEXT, start_date TEXT, end_date TEXT)');
const server={maintenanceList:{},sendMaintenanceList:async()=>{}};
const log={debug(){},info(){},error(){}};
const stubs={'../uptime-kuma-server':{UptimeKumaServer:{getInstance:()=>server}},'../utils/response-cache':{},'../../src/util':{log},'redbean-node':{R:{
 dispense(){return new Maintenance();},
 store(bean){return Number(db.prepare('INSERT INTO maintenance VALUES(?,?,?)').run(bean.title,bean.start_date,bean.end_date).lastInsertRowid);}
}}};
const Maintenance=load(source('server/model/maintenance.js','e452c2a1ef64ba8b723791b6f1f4dcfdf683ecf2'),{...stubs,'redbean-node/dist/bean-model':{BeanModel:class{constructor(){this.beanMeta={};}}},croner:require('croner'),dayjs:require('dayjs')});
const handlers={};
load(source('server/socket-handlers/maintenance-socket-handler.js','029d7f105ad2c15f89957bc516adfd4a826c751f'),{...stubs,'../util':{checkLogin(socket){if(socket.userID!==1)throw Error('unknown fixture user');}},'../model/maintenance':Maintenance}).maintenanceSocketHandler({userID:1,on(name,cb){handlers[name]=cb;}});
const {descriptor}=parse(source('src/pages/EditMaintenance.vue','4376d6c79e6b7d837b0d7ad53db9b4fd527fdb03'));
const stub={render(){return null;}};
const editor=load(ts.transpileModule(descriptor.script.content,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ESNext,esModuleInterop:true}}).outputText,{'vue-multiselect':stub,'@vuepic/vue-datepicker':stub,'../util-frontend':{timezoneList:()=>[]},'cronstrue/i18n':{},'../components/Confirm.vue':stub}).default;
editor.template=descriptor.template.content;
async function check(title,end,expected){
 const start='2036-01-20T12:00';
 const mount=document.createElement('div');document.body.append(mount);
 let reply,request;const warnings=[];
 const app=Vue.createApp({
  data:()=>({statusPageList:{},monitorList:{1:{id:1,active:1,pathName:'Example monitor'}},theme:'light'}),
  methods:{
   getMonitorList(cb){cb?.({ok:true});},
   addMaintenance(obj,callback){request=handlers.addMaintenance(obj,r=>{reply=r;callback(r);});},
   addMonitorMaintenance(id,monitors,callback){return callback({ok:true});},
   addMaintenanceStatusPage(id,pages,callback){return callback({ok:true});},
   getMaintenanceList(){},
   toastRes(r){if(!r.ok)warnings.push(r.msg);},
   toastError(msg){warnings.push(msg);}
  },
  render(){return Vue.h(editor,{ref:'editor'});}
 });
 app.component('font-awesome-icon',stub);
 Object.assign(app.config.globalProperties,{$route:{path:'/add-maintenance'},$t:x=>x,$router:{push(){}}});
 const root=app.mount(mount);
 await Vue.nextTick();const page=root.$refs.editor;
 page.affectedMonitors=[{id:1,pathName:'Example monitor'}];page.maintenance.timezoneOption='UTC';
 function set(e,v){e.value=v;e.dispatchEvent(new Event('input',{bubbles:true}));}
 const dates=mount.querySelectorAll('input[type=datetime-local]');
 set(mount.querySelector('#name'),title);set(dates[0],start);set(dates[1],end);
 await Vue.nextTick();const nativeValidity=mount.querySelector('form').checkValidity();
 mount.querySelector('#monitor-submit-btn').click();await Vue.nextTick();await request;
 const stored=db.prepare('SELECT title,start_date,end_date FROM maintenance WHERE title=?').get(title);
 const accepted=!!(stored&&reply?.ok);
 const errorVisible=!nativeValidity||warnings.length>0;
 const result={test:title,end,expected,nativeValidity,reply,stored,warnings,accepted,pass:expected?accepted:(!accepted&&!stored&&errorVisible)};
 rows.push(result);app.unmount();mount.remove();
}
(async()=>{
 await check('ordinary forward window','2036-01-20T13:00',true);
 await check('end before start','2036-01-20T11:00',false);
 for(const b of Object.values(server.maintenanceList))b.beanMeta.job?.stop();
 console.log(JSON.stringify({node:process.version,vue:Vue.version,results:rows},null,2));
 process.exitCode=Number(rows.some(x=>!x.pass));
})().catch(e=>{console.error(e);process.exit(2);});
