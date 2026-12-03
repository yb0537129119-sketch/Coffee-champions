import {json,digest} from "./_auth.js";
const clean=v=>String(v??"").trim();
const validDate=v=>/^20\d{2}-\d{2}-\d{2}$/.test(v);
async function getEmployee(env,token){
 if(typeof token!=="string"||token.length<40||token.length>100)return null;
 return await env.COFFEE_DB.prepare("SELECT e.id,e.name,l.id AS link_id FROM schedule_employee_links l JOIN schedule_employees e ON e.id=l.employee_id WHERE l.token_hash=? AND l.revoked_at IS NULL AND e.active=1").bind(await digest(token)).first();
}
export async function onRequestPost({request,env}){
 try{
  const b=await request.json(),token=clean(b.token),action=clean(b.action),employee=await getEmployee(env,token);
  if(!employee)return json({error:"הקישור אינו תקף או שבוטל. בקש מהמנהל קישור חדש."},401);
  if(action==="load"){
   const week=clean(b.week_start);
   if(!validDate(week))return json({error:"תאריך שבוע לא תקין."},400);
   const end=new Date(week+"T12:00:00");end.setDate(end.getDate()+7);
   const rows=await env.COFFEE_DB.prepare("SELECT a.shift_date,a.branch,a.slot,a.start_time,a.end_time FROM schedule_assignments a WHERE a.employee_id=? AND a.shift_date>=? AND a.shift_date<? ORDER BY a.shift_date,a.start_time").bind(employee.id,week,end.toISOString().slice(0,10)).all();
   const c=await env.COFFEE_DB.prepare("SELECT status,note FROM schedule_confirmations WHERE employee_id=? AND week_start=?").bind(employee.id,week).first();
   const av=await env.COFFEE_DB.prepare("SELECT shift_date,note FROM schedule_availability WHERE employee_id=? AND shift_date>=? AND shift_date<?").bind(employee.id,week,end.toISOString().slice(0,10)).all();
   return json({employee:employee.name,week_start:week,assignments:rows.results||[],confirmation:c||null,availability:av.results||[]},200,{"Cache-Control":"no-store"});
  }
  if(action==="confirm"||action==="constraint"){
   const week=clean(b.week_start),note=clean(b.note);
   if(!validDate(week)||note.length>300||(action==="constraint"&&!note))return json({error:"יש לבדוק את פרטי התשובה."},400);
   const status=action==="confirm"?"confirmed":"constraint";
   const before=await env.COFFEE_DB.prepare("SELECT * FROM schedule_confirmations WHERE employee_id=? AND week_start=?").bind(employee.id,week).first();
   await env.COFFEE_DB.prepare("INSERT INTO schedule_confirmations(employee_id,week_start,status,note) VALUES(?,?,?,?) ON CONFLICT(employee_id,week_start) DO UPDATE SET status=excluded.status,note=excluded.note,updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')").bind(employee.id,week,status,note||null).run();
   await env.COFFEE_DB.prepare("INSERT INTO schedule_audit_log(actor_type,actor_id,action,entity,entity_id,before_json,after_json) VALUES('employee',?,?,?,?,?,?)").bind(employee.id,status,"confirmation",employee.id+"|"+week,before?JSON.stringify(before):null,JSON.stringify({employee_id:employee.id,week_start:week,status,note})).run();
   return json({ok:true,status});
  }
  if(action==="availability"){
   const date=clean(b.shift_date),note=clean(b.note);
   if(!validDate(date)||note.length>300)return json({error:"תאריך או הערה אינם תקינים."},400);
   const before=await env.COFFEE_DB.prepare("SELECT * FROM schedule_availability WHERE employee_id=? AND shift_date=?").bind(employee.id,date).first();
   if(b.remove){
    await env.COFFEE_DB.prepare("DELETE FROM schedule_availability WHERE employee_id=? AND shift_date=?").bind(employee.id,date).run();
   }else{
    await env.COFFEE_DB.prepare("INSERT INTO schedule_availability(employee_id,shift_date,note,source) VALUES(?,?,?,'employee') ON CONFLICT(employee_id,shift_date) DO UPDATE SET note=excluded.note,source='employee',created_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')").bind(employee.id,date,note).run();
   }
   const after=b.remove?null:{employee_id:employee.id,shift_date:date,note};
   await env.COFFEE_DB.prepare("INSERT INTO schedule_audit_log(actor_type,actor_id,action,entity,entity_id,before_json,after_json) VALUES('employee',?,?,?,?,?,?)").bind(employee.id,b.remove?"remove_availability":"availability","availability",employee.id+"|"+date,before?JSON.stringify(before):null,after?JSON.stringify(after):null).run();
   return json({ok:true});
  }
  return json({error:"פעולה לא מוכרת."},400);
 }catch(e){return json({error:"לא ניתן להשלים את הפעולה: "+String(e?.message||e)},500)}
}
