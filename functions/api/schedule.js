import {json,requireAuth,sameOrigin,digest,randomToken} from "./_auth.js";
const BRANCHES=["ביתר עילית A","ביתר עילית B"];
const clean=v=>String(v??"").trim();
const validDate=v=>/^20\d{2}-\d{2}-\d{2}$/.test(v);
const validTime=v=>/^([01]\d|2[0-3]):[0-5]\d$/.test(v);
const weekEnd=start=>{const d=new Date(start+"T12:00:00");d.setDate(d.getDate()+7);return d.toISOString().slice(0,10)};
const allowed=(u,b)=>u.role==="admin"||u.branch===b;
async function audit(env,actor,action,entity,id,before,after){await env.COFFEE_DB.prepare("INSERT INTO schedule_audit_log(actor_type,actor_id,action,entity,entity_id,before_json,after_json) VALUES('manager',?,?,?,?,?,?)").bind(actor,action,entity,String(id),before?JSON.stringify(before):null,after?JSON.stringify(after):null).run()}
async function employeeInBranch(env,id,branch){return !!(await env.COFFEE_DB.prepare("SELECT 1 AS ok FROM schedule_employee_branches WHERE employee_id=? AND branch=?").bind(id,branch).first())}
export async function onRequestGet({request,env}){
 try{
  const user=await requireAuth(request,env);if(!user)return json({error:"נדרשת התחברות כמנהל."},401);
  const u=new URL(request.url),branch=u.searchParams.get("branch")||user.branch,week=u.searchParams.get("week_start");
  if(!BRANCHES.includes(branch)||!allowed(user,branch))return json({error:"אין הרשאה לסניף הזה."},403);
  if(!validDate(week))return json({error:"תאריך תחילת שבוע אינו תקין."},400);
  const end=weekEnd(week);
  const [employees,assignments,availability,confirmations,notes]=await Promise.all([
   env.COFFEE_DB.prepare("SELECT e.id,e.name,e.phone FROM schedule_employees e JOIN schedule_employee_branches eb ON eb.employee_id=e.id WHERE eb.branch=? AND e.active=1 ORDER BY e.name COLLATE NOCASE").bind(branch).all(),
   env.COFFEE_DB.prepare("SELECT a.id,a.employee_id,e.name AS employee,a.branch,a.shift_date,a.slot,a.start_time,a.end_time,a.version,a.updated_at FROM schedule_assignments a JOIN schedule_employees e ON e.id=a.employee_id WHERE a.shift_date>=? AND a.shift_date<? AND a.branch=? ORDER BY a.shift_date,a.slot,e.name").bind(week,end,branch).all(),
   env.COFFEE_DB.prepare("SELECT av.employee_id,av.shift_date,av.note FROM schedule_availability av JOIN schedule_employee_branches eb ON eb.employee_id=av.employee_id WHERE av.shift_date>=? AND av.shift_date<? AND eb.branch=?").bind(week,end,branch).all(),
   env.COFFEE_DB.prepare("SELECT c.employee_id,c.status,c.note FROM schedule_confirmations c JOIN schedule_employee_branches eb ON eb.employee_id=c.employee_id WHERE c.week_start=? AND eb.branch=?").bind(week,branch).all(),
   env.COFFEE_DB.prepare("SELECT shift_date,note FROM schedule_day_notes WHERE shift_date>=? AND shift_date<? AND branch=?").bind(week,end,branch).all()
  ]);
  return json({branch,week_start:week,week_end:end,employees:employees.results||[],assignments:assignments.results||[],availability:availability.results||[],confirmations:confirmations.results||[],notes:notes.results||[]},200,{"Cache-Control":"no-store"});
 }catch(e){return json({error:"לא ניתן לטעון את סידור העבודה: "+String(e?.message||e)},500)}
}
export async function onRequestPost({request,env}){
 try{
  if(!sameOrigin(request))return json({error:"הבקשה נדחתה."},403);
  const user=await requireAuth(request,env);if(!user)return json({error:"נדרשת התחברות כמנהל."},401);
  const b=await request.json(),action=clean(b.action),branch=clean(b.branch);
  if(!BRANCHES.includes(branch)||!allowed(user,branch))return json({error:"אין הרשאה לסניף הזה."},403);
  if(action==="add_employee"){
   const name=clean(b.name).replace(/\s+/g," "),phone=clean(b.phone);
   if(name.length<2||name.length>80||phone.length>30)return json({error:"שם או טלפון אינם תקינים."},400);
   let existing=await env.COFFEE_DB.prepare("SELECT id,phone FROM schedule_employees WHERE name=? COLLATE NOCASE AND active=1 ORDER BY created_at LIMIT 1").bind(name).first();
   const id=existing?.id||crypto.randomUUID();
   const already=existing?await employeeInBranch(env,id,branch):false;
   if(already)return json({error:"העובד כבר משויך לסניף הזה."},409);
   if(existing){
    await env.COFFEE_DB.prepare("INSERT INTO schedule_employee_branches(employee_id,branch) VALUES(?,?)").bind(id,branch).run();
    if(phone)await env.COFFEE_DB.prepare("UPDATE schedule_employees SET phone=? WHERE id=? AND (phone IS NULL OR phone='')").bind(phone,id).run();
   }else{
    await env.COFFEE_DB.batch([
     env.COFFEE_DB.prepare("INSERT INTO schedule_employees(id,name,phone) VALUES(?,?,?)").bind(id,name,phone||null),
     env.COFFEE_DB.prepare("INSERT INTO schedule_employee_branches(employee_id,branch) VALUES(?,?)").bind(id,branch)
    ]);
   }
   await audit(env,user.username,existing?"add_branch":"create","employee",id,null,{id,name,phone,branch});
   return json({ok:true,employee:{id,name,phone:phone||existing?.phone||""},linkedExisting:!!existing});
  }
  if(action==="link"){
   const employeeId=clean(b.employee_id);
   if(!await employeeInBranch(env,employeeId,branch))return json({error:"העובד לא משויך לסניף."},404);
   const token=randomToken(32),hash=await digest(token);
   await env.COFFEE_DB.prepare("UPDATE schedule_employee_links SET revoked_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE employee_id=? AND revoked_at IS NULL").bind(employeeId).run();
   await env.COFFEE_DB.prepare("INSERT INTO schedule_employee_links(employee_id,token_hash) VALUES(?,?)").bind(employeeId,hash).run();
   await audit(env,user.username,"issue_link","employee_link",employeeId,null,{issued:true});
   return json({ok:true,url:new URL("/worker.html#"+token,request.url).toString()});
  }
  if(action==="revoke_link"){
   const employeeId=clean(b.employee_id);
   if(!await employeeInBranch(env,employeeId,branch))return json({error:"העובד לא משויך לסניף."},404);
   await env.COFFEE_DB.prepare("UPDATE schedule_employee_links SET revoked_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE employee_id=? AND revoked_at IS NULL").bind(employeeId).run();
   await audit(env,user.username,"revoke_link","employee_link",employeeId,{active:true},{active:false});
   return json({ok:true});
  }
  if(action==="assign"){
   const employeeId=clean(b.employee_id),date=clean(b.shift_date),slot=clean(b.slot),start=clean(b.start_time),end=clean(b.end_time);
   if(!validDate(date)||!["morning","evening","late","off"].includes(slot)||!await employeeInBranch(env,employeeId,branch))return json({error:"פרטי השיבוץ אינם תקינים."},400);
   if(slot!=="off"&&(!validTime(start)||!validTime(end)||start===end))return json({error:"שעות המשמרת אינן תקינות."},400);
   const current=await env.COFFEE_DB.prepare("SELECT * FROM schedule_assignments WHERE employee_id=? AND shift_date=? AND slot=?").bind(employeeId,date,slot).first();
   if(current&&current.branch!==branch)return json({error:"העובד כבר שובץ למשמרת הזאת בסניף אחר."},409);
   if(slot==="off"){
    const all=await env.COFFEE_DB.prepare("SELECT * FROM schedule_assignments WHERE employee_id=? AND shift_date=?").bind(employeeId,date).all();
    const stmts=(all.results||[]).map(row=>env.COFFEE_DB.prepare("DELETE FROM schedule_assignments WHERE id=? AND version=?").bind(row.id,row.version));
    if(stmts.length)await env.COFFEE_DB.batch(stmts);
    await env.COFFEE_DB.prepare("INSERT INTO schedule_assignments(employee_id,branch,shift_date,slot,start_time,end_time,created_by) VALUES(?,?,?,'off',NULL,NULL,?)").bind(employeeId,branch,date,user.username).run();
    await audit(env,user.username,"set_day_off","assignment",employeeId,all.results||[],{branch,shift_date:date,slot:"off"});
    return json({ok:true});
   }
   const off=await env.COFFEE_DB.prepare("SELECT * FROM schedule_assignments WHERE employee_id=? AND shift_date=? AND slot='off'").bind(employeeId,date).first();
   if(off)await env.COFFEE_DB.prepare("DELETE FROM schedule_assignments WHERE id=? AND version=?").bind(off.id,off.version).run();
   if(current){
    const result=await env.COFFEE_DB.prepare("UPDATE schedule_assignments SET start_time=?,end_time=?,version=version+1,updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=? AND version=? AND branch=?").bind(start,end,current.id,Number(b.version),branch).run();
    if(!result.meta?.changes)return json({error:"השיבוץ השתנה בינתיים אצל מנהל אחר. רענן את השבוע ונסה שוב."},409);
    await audit(env,user.username,"update","assignment",current.id,current,{...current,start_time:start,end_time:end,version:current.version+1});
    return json({ok:true});
   }
   if(b.version!==undefined&&Number(b.version)!==0)return json({error:"המשבצת השתנתה. רענן ונסה שוב."},409);
   const r=await env.COFFEE_DB.prepare("INSERT INTO schedule_assignments(employee_id,branch,shift_date,slot,start_time,end_time,created_by) VALUES(?,?,?,?,?,?,?)").bind(employeeId,branch,date,slot,start,end,user.username).run();
   await audit(env,user.username,"create","assignment",r.meta?.last_row_id,null,{employee_id:employeeId,branch,shift_date:date,slot,start_time:start,end_time:end});
   return json({ok:true,id:r.meta?.last_row_id});
  }
  if(action==="remove_assignment"){
   const id=Number(b.id),version=Number(b.version);
   const row=await env.COFFEE_DB.prepare("SELECT * FROM schedule_assignments WHERE id=? AND branch=?").bind(id,branch).first();
   if(!row)return json({error:"השיבוץ לא נמצא."},404);
   const r=await env.COFFEE_DB.prepare("DELETE FROM schedule_assignments WHERE id=? AND version=? AND branch=?").bind(id,version,branch).run();
   if(!r.meta?.changes)return json({error:"השיבוץ השתנה אצל מנהל אחר. רענן ונסה שוב."},409);
   await audit(env,user.username,"delete","assignment",id,row,null);
   return json({ok:true});
  }
  if(action==="availability"){
   const employeeId=clean(b.employee_id),date=clean(b.shift_date),note=clean(b.note);
   if(!validDate(date)||note.length>300||!await employeeInBranch(env,employeeId,branch))return json({error:"פרטי האילוץ אינם תקינים."},400);
   const old=await env.COFFEE_DB.prepare("SELECT * FROM schedule_availability WHERE employee_id=? AND shift_date=?").bind(employeeId,date).first();
   await env.COFFEE_DB.prepare("INSERT INTO schedule_availability(employee_id,shift_date,note,source) VALUES(?,?,?,'manager') ON CONFLICT(employee_id,shift_date) DO UPDATE SET note=excluded.note,source='manager',created_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')").bind(employeeId,date,note).run();
   await audit(env,user.username,"availability","availability",employeeId+"|"+date,old,{employee_id:employeeId,shift_date:date,note});
   return json({ok:true});
  }
  if(action==="note"){
   const date=clean(b.shift_date),note=clean(b.note);
   if(!validDate(date)||note.length>500)return json({error:"הערה לא תקינה."},400);
   const old=await env.COFFEE_DB.prepare("SELECT * FROM schedule_day_notes WHERE branch=? AND shift_date=?").bind(branch,date).first();
   if(note)await env.COFFEE_DB.prepare("INSERT INTO schedule_day_notes(branch,shift_date,note,updated_by) VALUES(?,?,?,?) ON CONFLICT(branch,shift_date) DO UPDATE SET note=excluded.note,updated_by=excluded.updated_by,updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')").bind(branch,date,note,user.username).run();
   else await env.COFFEE_DB.prepare("DELETE FROM schedule_day_notes WHERE branch=? AND shift_date=?").bind(branch,date).run();
   await audit(env,user.username,"note","day_note",branch+"|"+date,old,note?{branch,shift_date:date,note}:null);
   return json({ok:true});
  }
  if(action==="confirm_status"){
   const employeeId=clean(b.employee_id),week=clean(b.week_start),status=clean(b.status),note=clean(b.note);
   if(!validDate(week)||!["sent","confirmed","constraint"].includes(status)||note.length>300||!await employeeInBranch(env,employeeId,branch))return json({error:"סטטוס אישור לא תקין."},400);
   const old=await env.COFFEE_DB.prepare("SELECT * FROM schedule_confirmations WHERE employee_id=? AND week_start=?").bind(employeeId,week).first();
   await env.COFFEE_DB.prepare("INSERT INTO schedule_confirmations(employee_id,week_start,status,note) VALUES(?,?,?,?) ON CONFLICT(employee_id,week_start) DO UPDATE SET status=excluded.status,note=excluded.note,updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')").bind(employeeId,week,status,note||null).run();
   await audit(env,user.username,"confirmation_status","confirmation",employeeId+"|"+week,old,{employee_id:employeeId,week_start:week,status,note});
   return json({ok:true});
  }
  return json({error:"פעולה לא מוכרת."},400);
 }catch(e){const message=String(e?.message||e);if(/UNIQUE constraint|constraint failed/i.test(message))return json({error:"המשבצת נתפסה או השתנתה אצל מנהל אחר. רענן את השבוע ונסה שוב."},409);return json({error:"לא ניתן לשמור: "+message},500)}
}
