'use strict';

const {emit}=require('./survival-sound.cjs');
const jobs={
  install:{label:'Ремонт генератора',duration:8500,tool:'hammer',noise:24},
  fill:{label:'Заправка',duration:3800,tool:'fuel',noise:7},
  start:{label:'Пуск',duration:2300,tool:'repair',noise:32},
  pack:{label:'Демонтаж',duration:4800,tool:'hammer',noise:14},
  aid:{label:'Первая помощь',duration:4300,tool:'kits',noise:4},
  dress:{label:'Перевязка',duration:2200,tool:'bandage',noise:3},
  brace:{label:'Укрепление двери',duration:3500,tool:'boards',noise:21}
};
const gap=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
const operating=(room,now)=>room.powerUntil>now;
function atEntrance(room,member){
  if(!room.shelter || member.vehicle) return false;
  const house=room.area.byBuilding.get(room.shelter);
  const target=house?.door;
  return Boolean(target && !member.inside && gap(target,member)<2.4 && (gap(target,member)<0.1 ||
    room.area.wall(member.x,member.y,Math.atan2(target.y-member.y,target.x-member.x),gap(target,member))===null));
}
function cancel(member,reason){
  if(!member.work) return;
  delete member.work;
  delete member.using;
  member.workNote=reason;
  member.noteUntil=member.last+4000;
}
function blocked(room,m,job,now,clear){
  if(m.evacuating || !m.health || m.vehicle || m.reload || m.swing?.until>now || m.dodge?.until>now) return 'Сначала освободите руки и остановитесь.';
  if(job.patient){
    const patient=room.members.get(job.patient);
    for(const helper of room.members.values()) if(helper.evacuating===job.patient) return 'Для помощи положите раненого на землю.';
    if(!patient || patient.vehicle || patient.inside!==m.inside || gap(m,patient)>1.85 || !clear(room.area,m,patient))
      return 'Подойдите к пострадавшему вплотную.';
    if(job.revive && patient.health>0 || !job.revive && patient.health<=0) return 'Состояние напарника изменилось.';
    if(job.kind==='dress') return !m.bandage?'Нужен бинт.':!patient.needs.wounds?'Нет открытых ран.':'';
    if(!m.kits) return 'Нужна аптечка.';
    if(patient.health>=3 && !patient.needs.wounds) return 'Помощь уже оказана.';
    return '';
  }
  if(job.kind==='brace'){
    const house=room.area.byBuilding.get(m.inside);
    if(!house || gap(m,{x:house.width/2,y:house.height-.9})>=1.65) return 'Подойдите к двери изнутри.';
    if(!room.closed.has(house.id)) return 'Сначала закройте дверь.';
    if(!m.boards) return 'Нужны доски.';
    return room.boards.get(house.id)>=6?'Дверь уже укреплена.':'';
  }
  if(job.site!==room.shelter || !atEntrance(room,m)) return 'Выйдите наружу к двери убежища.';
  if(operating(room,now)) return 'Сначала заглушите генератор.';
  if(job.kind==='install'){
    if(room.generator) return 'Генератор уже установлен.';
    if(!m.gear?.hammer?.condition || !m.hammer) return 'Нужен исправный молоток из мастерской.';
    if(!m.genset || !(m.scrap>=2)) return 'Найдите сломанный генератор и две детали в хозяйственном здании.';
    return '';
  }
  if(!room.generator) return 'Сначала установите генератор.';
  if(job.kind==='fill') return room.reserve?'Бак уже полный.':!m.fuel?'Нужна канистра топлива.':'';
  if(job.kind==='pack'){
    if(room.reserve) return 'Перед переносом израсходуйте топливо.';
    return !m.hammer || !m.gear?.hammer?.condition?'Для демонтажа нужен исправный молоток.':'';
  }
  return room.reserve?'':'Сначала заправьте генератор.';
}

function begin(room,m,kind,now,clear,patient){
  const spec=jobs[kind];
  if(m.move?.x || m.move?.y) return 'Сначала остановитесь.';
  const job={kind,patient:patient?.id,revive:patient?.health<=0,site:room.shelter,
    inside:m.inside,x:m.x,y:m.y,health:m.health,until:now+spec.duration};
  const reason=blocked(room,m,job,now,clear);
  if(reason) return reason;
  for(const other of room.members.values()){
    const current=other.work;
    if(!current) continue;
    if(patient ? current.patient===patient.id : kind==='brace' ? current.kind==='brace' && current.inside===m.inside :
       !current.patient && current.kind!=='brace') return 'Напарник уже занят этим. Прикройте его.';
  }
  delete m.workNote;
  m.work=job;
  m.using={item:spec.tool,until:job.until};
  emit(room,m,spec.tool,now,spec.noise);
  return spec.label+' · оставайтесь на месте. Движение отменит действие.';
}
function advanceWork(room,m,now,clear,fits){
  const j=m.work;
  if(!j) return;
  const spec=jobs[j.kind];
  if(now-m.last>950 || m.inside!==j.inside || gap(j,m)>.12 || m.health<j.health || m.move?.x || m.move?.y){
    return cancel(m,'Прервано. Материалы сохранены.');
  }
  if(now<j.until){
    if(spec.noise>8 && !(j.nextNoise>now)){
      j.nextNoise=now+1000;
      room.noises.set(m.id,{x:m.x,y:m.y,inside:m.inside,range:spec.noise,until:now+1300});
      emit(room,m,spec.tool,now,spec.noise);
    }
    return;
  }
  const problem=blocked(room,m,j,now,clear);
  if(problem) return cancel(m,problem);
  switch(j.kind){
    case 'install':
      m.genset--;m.scrap-=2;m.gear.hammer.condition=Math.max(0,m.gear.hammer.condition-5);
      room.generator=true;
      return cancel(m,'Генератор отремонтирован. Осталось заправить бак.');
    case 'fill':
      m.fuel--;room.reserve=600000;
      return cancel(m,'Бак полон. Запускайте, когда нужен свет.');
    case 'start':
      room.powerUntil=now+room.reserve;
      room.reserve=0;
      return cancel(m,'Мотор слышно на улице. Следите за входом.');
    case 'pack':
      if(!fits(m,'genset')) return cancel(m,'Освободите место в рюкзаке для генератора.');
      m.genset++;room.generator=false;
      m.gear.hammer.condition=Math.max(0,m.gear.hammer.condition-2);
      return cancel(m,'Генератор снят. В другом доме понадобится ремонт креплений.');
    case 'brace': {
      const tool=m.gear.hammer;
      m.boards--;
      room.boards.set(m.inside,Math.min(6,(room.boards.get(m.inside)||0)+(tool?.condition?4:3)));
      if(tool?.condition) tool.condition=Math.max(0,tool.condition-2);
      return cancel(m,'Вход укреплён.');
    }
    case 'dress':
      m.bandage--;room.members.get(j.patient).needs.wounds--;
      return cancel(m,'Рана перевязана.');
    case 'aid': {
      const patient=room.members.get(j.patient);
      m.kits--;
      patient.health=j.revive?2:3;
      patient.needs.wounds=j.revive?1:0;
      return cancel(m,j.revive?'Напарник поднялся. Осталась рана, понадобится бинт.':'Помощь оказана.');
    }
  }
}

function stop(room,now){
  room.reserve=Math.max(0,room.powerUntil-now);
  room.powerUntil=0;
  room.noises.delete('generator');
}
module.exports={begin,advanceWork,cancel,atEntrance,stop,jobs};
