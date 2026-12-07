import {json,requireAuth,sameOrigin} from "./_auth.js";
const BRANCHES=["ביתר עילית A","ביתר עילית B"];
const clean=(value,max)=>String(value??"").trim().slice(0,max);
export async function onRequestPost({request,env}){
 try{
  if(!sameOrigin(request))return json({error:"הבקשה נדחתה."},403);
  const body=await request.json();
  const branch=clean(body.branch,40),employee=clean(body.employee,80);
  const rating=Number(body.rating);
  const answers={
   atmosphere:clean(body.atmosphere,1500),
   improvement:clean(body.improvement,2000),
   equipment:clean(body.equipment,1500),
   management:clean(body.management,1500),
   teamwork:clean(body.teamwork,1500),
   comfort:clean(body.comfort,1500),
   concern:clean(body.concern,2000),
   suggestion:clean(body.suggestion,2000)
  };
  if(!BRANCHES.includes(branch)||employee.length<2||!Number.isInteger(rating)||rating<1||rating>5)
   return json({error:"יש לבחור סניף, עובד ודירוג תקינים."},400);
  const exists=await env.COFFEE_DB.prepare(
   "SELECT 1 AS ok FROM branch_employees WHERE branch=? AND employee=? UNION SELECT 1 AS ok FROM employee_subscriptions WHERE branch=? AND employee=? LIMIT 1"
  ).bind(branch,employee,branch,employee).first();
  if(!exists)return json({error:"העובד לא נמצא ברשימת העובדים של הסניף. רעננו ובחרו עובד מהרשימה."},400);
  const recent=await env.COFFEE_DB.prepare(
   "SELECT id FROM employee_feedback WHERE branch=? AND employee=? AND julianday(created_at)>julianday('now','-30 seconds') LIMIT 1"
  ).bind(branch,employee).first();
  if(recent)return json({error:"המשוב האחרון כבר נקלט. אפשר לשלוח משוב נוסף בעוד חצי דקה."},429);
  const result=await env.COFFEE_DB.prepare(
   "INSERT INTO employee_feedback(branch,employee,rating,answers_json) VALUES(?,?,?,?)"
  ).bind(branch,employee,rating,JSON.stringify(answers)).run();
  return json({ok:true,id:result.meta?.last_row_id},201,{"Cache-Control":"no-store"});
 }catch{return json({error:"לא ניתן לשמור את המשוב כרגע. נסו שוב בעוד רגע."},500)}
}
export async function onRequestGet({request,env}){
 try{
  const user=await requireAuth(request,env);
  if(!user||!["admin","branch"].includes(user.role))
   return json({error:"הצפייה במשובים מותרת למנהלים בלבד. התחברו לחשבון מנהל."},403);
  const url=new URL(request.url);
  let branch=url.searchParams.get("branch");
  if(branch&&!BRANCHES.includes(branch))return json({error:"הסניף שנבחר אינו תקין."},400);
  // מנהל סניף רואה רק את הסניף המשויך לחשבון שלו.
  if(user.role==="branch"){
   if(!BRANCHES.includes(user.branch))return json({error:"לא הוגדר סניף לחשבון המנהל."},403);
   if(branch&&branch!==user.branch)return json({error:"אין הרשאה לצפות במשובים של סניף אחר."},403);
   branch=user.branch;
  }
  const rows=branch
   ? await env.COFFEE_DB.prepare("SELECT id,branch,employee,rating,answers_json,created_at FROM employee_feedback WHERE branch=? ORDER BY created_at DESC LIMIT 500").bind(branch).all()
   : await env.COFFEE_DB.prepare("SELECT id,branch,employee,rating,answers_json,created_at FROM employee_feedback ORDER BY created_at DESC LIMIT 500").all();
  return json({feedback:(rows.results||[]).map(row=>({...row,answers:(()=>{try{return JSON.parse(row.answers_json)}catch{return {}}})()}))},200,{"Cache-Control":"no-store"});
 }catch{return json({error:"לא ניתן לטעון את המשובים."},500)}
}
