const {onCall, HttpsError} = require("firebase-functions/v2/https");
const {setGlobalOptions} = require("firebase-functions/v2");
const admin=require("firebase-admin");
admin.initializeApp();
setGlobalOptions({region:"asia-southeast1",maxInstances:5});

const db=admin.firestore();
const ts=admin.firestore.FieldValue.serverTimestamp();

const pad=(n,p)=>`${p}${String(n).padStart(6,"0")}`;
async function counter(tx,key,prefix){
  const ref=db.doc(`counters/${key}`);
  const s=await tx.get(ref);
  const n=(s.exists?s.data().value:0)+1;
  tx.set(ref,{value:n,updatedAt:ts},{merge:true});
  return pad(n,prefix);
}
async function userByUid(uid){
  const s=await db.doc(`users/${uid}`).get();
  if(!s.exists) throw new HttpsError("not-found","Hồ sơ người dùng chưa tồn tại.");
  return {ref:s.ref,data:s.data()};
}
function requireAuth(req){if(!req.auth)throw new HttpsError("unauthenticated","Bạn cần đăng nhập.");}
function role(req){return req.auth?.token?.role||"MEMBER";}
function requireStaff(req){requireAuth(req);if(!["MOD","ADMIN","SUPER_ADMIN","OWNER"].includes(role(req)))throw new HttpsError("permission-denied","Không có quyền.");}
function publicNum(pid,p){const m=String(pid||"").match(new RegExp("^"+p+"(\\d+)$"));return m?Number(m[1]):0;}

exports.bootstrapUser=onCall(async req=>{
  requireAuth(req);
  const uid=req.data.uid||req.auth.uid;
  if(uid!==req.auth.uid)throw new HttpsError("permission-denied","UID không hợp lệ.");
  const email=String(req.data.email||"").trim().toLowerCase();
  const username=String(req.data.username||"").trim();
  const displayName=String(req.data.displayName||username).trim();
  if(!/^[A-Za-z0-9_]{3,24}$/.test(username))throw new HttpsError("invalid-argument","Tên đăng nhập 3-24 ký tự, chỉ chữ/số/_.");

  const uref=db.doc(`users/${uid}`), nref=db.doc(`usernames/${username.toLowerCase()}`);
  let pid;
  await db.runTransaction(async tx=>{
    const [us,ns]=await Promise.all([tx.get(uref),tx.get(nref)]);
    if(us.exists){pid=us.data().publicId;return;}
    if(ns.exists)throw new HttpsError("already-exists","Tên đăng nhập đã được sử dụng.");
    pid=await counter(tx,"users","U");
    tx.create(nref,{uid,createdAt:ts});
    tx.set(uref,{publicId:pid,username,email,displayName,avatar:"👤",cover:"",bio:"",
      role:"MEMBER",exp:100,linhThach:100,canhGioi:"Phàm Nhân",tang:1,titles:[],
      isVerified:false,verificationType:null,verifiedBy:null,verifiedAt:null,status:"ACTIVE",
      totalQuestions:0,totalAnswers:0,bestAnswers:0,verifiedAnswers:0,thanksReceived:0,votesReceived:0,
      createdAt:ts,updatedAt:ts,lastLoginAt:ts,deletedAt:null});
  });
  await admin.auth().setCustomUserClaims(uid,{role:"MEMBER",publicId:pid});
  const s=await uref.get();
  return {success:true,user:{uid,...s.data(),id:publicNum(pid,"U")}};
});

exports.createQuestion=onCall(async req=>{
  requireAuth(req); const {ref:u,data:uData}=await userByUid(req.auth.uid);
  const title=String(req.data.title||"").trim(),content=String(req.data.content||"").trim();
  const subject=String(req.data.subject||"Chung"),grade=String(req.data.grade||"Lớp 10");
  const reward=Number(req.data.rewardExp||30);
  const allowed=[10,20,30,40,50,60];
  if(!title||!content||!allowed.includes(reward))throw new HttpsError("invalid-argument","Dữ liệu câu hỏi không hợp lệ.");
  if(uData.status!=="ACTIVE")throw new HttpsError("permission-denied","Tài khoản đang bị khóa.");
  const qref=db.collection("questions").doc();
  await db.runTransaction(async tx=>{
    const us=await tx.get(u);
    const d=us.data();
    if((d.exp||0)<reward)throw new HttpsError("failed-precondition","Không đủ EXP.");
    const pid=await counter(tx,"questions","Q");
    tx.update(u,{exp:d.exp-reward,totalQuestions:(d.totalQuestions||0)+1,updatedAt:ts});
    tx.set(qref,{publicId:pid,authorId:req.auth.uid,authorPublicId:d.publicId,title,content,subject,grade,
      category:"Chung",rewardExp:reward,questionCostExp:reward,status:"OPEN",answerCount:0,views:0,likes:0,
      tags:Array.isArray(req.data.tags)?req.data.tags.slice(0,10):[],createdAt:ts,updatedAt:ts,deletedAt:null});
  });
  return {success:true,message:"Đã tạo câu hỏi."};
});

exports.submitAnswer=onCall(async req=>{
  requireAuth(req); const {ref:u,data:uData}=await userByUid(req.auth.uid);
  const qref=db.doc(`questions/${req.data.questionId}`), qs=await qref.get();
  if(!qs.exists)throw new HttpsError("not-found","Không tìm thấy câu hỏi.");
  const q=qs.data();
  if(q.status!=="OPEN")throw new HttpsError("failed-precondition","Câu hỏi không còn nhận trả lời.");
  if(q.authorId===req.auth.uid)throw new HttpsError("permission-denied","Không thể tự trả lời câu hỏi của mình.");
  const content=String(req.data.content||"").trim(); if(!content)throw new HttpsError("invalid-argument","Nội dung trống.");
  const aref=db.collection("answers").doc();
  await db.runTransaction(async tx=>{
    const [uq,us]=await Promise.all([tx.get(qref),tx.get(u)]);
    const qq=uq.data(), uu=us.data();
    if((qq.answerCount||0)>=2)throw new HttpsError("failed-precondition","Câu hỏi đã đủ 2 câu trả lời.");
    const pid=await counter(tx,"answers","A");
    const reward=Math.floor((qq.rewardExp||10)/2);
    tx.set(aref,{publicId:pid,questionId:qq.publicId,authorId:req.auth.uid,authorPublicId:uu.publicId,content,
      voteCount:0,thanksCount:0,fiveStarCount:0,isBest:false,isVerified:false,rewardExpAwarded:reward,
      createdAt:ts,updatedAt:ts,deletedAt:null});
    tx.update(qref,{answerCount:(qq.answerCount||0)+1,updatedAt:ts});
    tx.update(u,{exp:(uu.exp||0)+reward,totalAnswers:(uu.totalAnswers||0)+1,updatedAt:ts});
    const nref=db.collection("notifications").doc();
    const npid=await counter(tx,"notifications","N");
    tx.set(nref,{publicId:npid,userId:qq.authorId,type:"ANSWER",title:"Có câu trả lời mới",
      message:`Có người đã trả lời câu hỏi ${qq.publicId}.`,referenceId:pid,isRead:false,createdAt:ts});
  });
  return {success:true};
});

exports.toggleVote=onCall(async req=>{
  requireAuth(req); const aid=req.data.answerId, vref=db.doc(`votes/${aid}_${req.auth.uid}`);
  const aref=db.doc(`answers/${aid}`), uref=db.doc(`users/${req.auth.uid}`);
  await db.runTransaction(async tx=>{
    const [vs,as,us]=await Promise.all([tx.get(vref),tx.get(aref),tx.get(uref)]);
    if(!as.exists||!us.exists)throw new HttpsError("not-found","Không tìm thấy dữ liệu.");
    const a=as.data();
    if(vs.exists){tx.delete(vref);tx.update(aref,{voteCount:Math.max(0,(a.voteCount||0)-1)});}
    else {tx.set(vref,{userId:req.auth.uid,answerId:aid,value:1,createdAt:ts});tx.update(aref,{voteCount:(a.voteCount||0)+1});}
  });
  return {success:true};
});
exports.toggleThank=onCall(async req=>{
  requireAuth(req); const aid=req.data.answerId,tref=db.doc(`thanks/${aid}_${req.auth.uid}`),aref=db.doc(`answers/${aid}`);
  await db.runTransaction(async tx=>{
    const [s,a]=await Promise.all([tx.get(tref),tx.get(aref)]);
    if(!a.exists)throw new HttpsError("not-found","Không tìm thấy câu trả lời.");
    const d=a.data();
    if(s.exists){tx.delete(tref);tx.update(aref,{thanksCount:Math.max(0,(d.thanksCount||0)-1)});}
    else {tx.set(tref,{userId:req.auth.uid,answerId:aid,createdAt:ts});tx.update(aref,{thanksCount:(d.thanksCount||0)+1});}
  });
  return {success:true};
});
exports.selectBest=onCall(async req=>{
  requireAuth(req); const {data:u}=await userByUid(req.auth.uid);
  const aref=db.doc(`answers/${req.data.answerId}`);
  const as=await aref.get(); if(!as.exists)throw new HttpsError("not-found","Không tìm thấy câu trả lời.");
  const a=as.data(), qref=db.doc(`questions/${a.questionId}`),qs=await qref.get();
  if(!qs.exists||qs.data().authorId!==req.auth.uid)throw new HttpsError("permission-denied","Chỉ người hỏi được chọn.");
  if(a.isBest) return {success:true,data:{bonusExp:0}};
  const bonus=Math.ceil((qs.data().rewardExp||10)/2), target=db.doc(`users/${a.authorId}`);
  await db.runTransaction(async tx=>{
    const [ans,qu,tu]=await Promise.all([tx.get(aref),tx.get(qref),tx.get(target)]);
    const ad=ans.data(),qd=qu.data(),td=tu.data();
    if(ad.isBest) return;
    tx.update(aref,{isBest:true,rewardExpAwarded:(ad.rewardExpAwarded||0)+bonus,updatedAt:ts});
    tx.update(target,{exp:(td.exp||0)+bonus,bestAnswers:(td.bestAnswers||0)+1,updatedAt:ts});
    tx.update(qref,{status:"RESOLVED",updatedAt:ts});
  });
  return {success:true,data:{bonusExp:bonus}};
});
exports.buyChill=onCall(async req=>{
  requireAuth(req); const item=db.doc(`chillItems/${req.data.itemId}`),uref=db.doc(`users/${req.auth.uid}`),iref=db.doc(`inventory/${req.auth.uid}_${req.data.itemId}`);
  await db.runTransaction(async tx=>{
    const [is,us,inv]=await Promise.all([tx.get(item),tx.get(uref),tx.get(iref)]);
    if(!is.exists||!us.exists)throw new HttpsError("not-found","Không tìm thấy vật phẩm.");
    const i=is.data(),u=us.data();
    if((u.exp||0)<i.expPrice||(u.linhThach||0)<i.stonePrice)throw new HttpsError("failed-precondition","Không đủ tài nguyên.");
    tx.update(uref,{exp:u.exp-i.expPrice,linhThach:u.linhThach-i.stonePrice,updatedAt:ts});
    tx.set(iref,{userId:req.auth.uid,itemId:item.id,quantity:(inv.exists?inv.data().quantity:0)+1,updatedAt:ts},{merge:true});
  });
  return {success:true,user:await windowProfile(req.auth.uid)};
});
async function windowProfile(uid){const s=await db.doc(`users/${uid}`).get();return {uid,...s.data(),id:publicNum(s.data().publicId,"U")};}

exports.adminListUsers=onCall(async req=>{
  requireStaff(req); const q=await db.collection("users").orderBy("createdAt","desc").limit(100).get();
  return {success:true,data:q.docs.map(d=>({...d.data(),id:publicNum(d.data().publicId,"U"),firebaseUid:d.id}))};
});
exports.adminAdjustExp=onCall(async req=>{
  requireStaff(req); const targetQ=await db.collection("users").where("publicId","==",req.data.publicId).limit(1).get();
  if(targetQ.empty)throw new HttpsError("not-found","Không tìm thấy user.");
  const ref=targetQ.docs[0].ref, amount=Math.trunc(Number(req.data.amount||0)), reason=String(req.data.reason||"Admin");
  if(!Number.isFinite(amount)||Math.abs(amount)>1000000)throw new HttpsError("invalid-argument","Mức thay đổi không hợp lệ.");
  await db.runTransaction(async tx=>{
    const s=await tx.get(ref),old=s.data();
    tx.update(ref,{exp:Math.max(0,(old.exp||0)+amount),updatedAt:ts});
    const ar=db.collection("auditLogs").doc(); const pid=await counter(tx,"auditLogs","L");
    tx.set(ar,{publicId:pid,actorId:req.auth.uid,action:"CHANGE_EXP",targetId:ref.id,oldValue:String(old.exp||0),newValue:String((old.exp||0)+amount),reason,createdAt:ts});
  });
  return {success:true};
});
exports.setRole=onCall(async req=>{
  requireStaff(req); if(!["ADMIN","SUPER_ADMIN","OWNER","MOD","MEMBER"].includes(req.data.role))throw new HttpsError("invalid-argument","Role không hợp lệ.");
  const q=await db.collection("users").where("publicId","==",req.data.publicId).limit(1).get();if(q.empty)throw new HttpsError("not-found","User không tồn tại.");
  const ref=q.docs[0].ref, uid=ref.id, old=q.docs[0].data().role;
  if(req.data.role==="OWNER"&&role(req)!=="OWNER")throw new HttpsError("permission-denied","Chỉ OWNER mới cấp OWNER.");
  await ref.update({role:req.data.role,updatedAt:ts});
  await admin.auth().setCustomUserClaims(uid,{role:req.data.role,publicId:req.data.publicId});
  await db.collection("auditLogs").add({actorId:req.auth.uid,action:"CHANGE_ROLE",targetId:uid,oldValue:old,newValue:req.data.role,createdAt:ts});
  return {success:true};
});
exports.banUser=onCall(async req=>{
  requireStaff(req); const q=await db.collection("users").where("publicId","==",req.data.publicId).limit(1).get();if(q.empty)throw new HttpsError("not-found","User không tồn tại.");
  await q.docs[0].ref.update({status:"BANNED",banReason:String(req.data.reason||"Vi phạm quy định"),updatedAt:ts});
  await db.collection("auditLogs").add({actorId:req.auth.uid,action:"BAN",targetId:q.docs[0].id,oldValue:"ACTIVE",newValue:"BANNED",createdAt:ts});
  return {success:true};
});
exports.unbanUser=onCall(async req=>{
  requireStaff(req); const q=await db.collection("users").where("publicId","==",req.data.publicId).limit(1).get();if(q.empty)throw new HttpsError("not-found","User không tồn tại.");
  await q.docs[0].ref.update({status:"ACTIVE",banReason:null,updatedAt:ts});
  await db.collection("auditLogs").add({actorId:req.auth.uid,action:"UNBAN",targetId:q.docs[0].id,oldValue:"BANNED",newValue:"ACTIVE",createdAt:ts});
  return {success:true};
});
exports.verifyAnswer=onCall(async req=>{
  requireStaff(req); const ref=db.doc(`answers/${req.data.answerId}`); const s=await ref.get();if(!s.exists)throw new HttpsError("not-found","Answer không tồn tại.");
  await ref.update({isVerified:!!req.data.verified,verifiedBy:req.auth.uid,verifiedAt:ts,updatedAt:ts});
  await db.collection("auditLogs").add({actorId:req.auth.uid,action:req.data.verified?"VERIFY":"UNVERIFY",targetId:ref.id,createdAt:ts});
  return {success:true};
});

exports.adminAuditLogs=onCall(async req=>{
  requireStaff(req);
  const q=await db.collection("auditLogs").orderBy("createdAt","desc").limit(50).get();
  return {success:true,data:q.docs.map(d=>({id:d.id,...d.data()}))};
});

exports.createReport=onCall(async req=>{
  requireAuth(req);
  const type=String(req.data.type||"QUESTION"), targetId=String(req.data.targetId||"");
  const reason=String(req.data.reason||"").trim();
  if(!targetId||!reason)throw new HttpsError("invalid-argument","Thiếu nội dung báo cáo.");
  const ref=db.collection("reports").doc(), pid=await db.runTransaction(async tx=>counter(tx,"reports","R"));
  await ref.set({publicId:pid,reporterId:req.auth.uid,type,targetId,reason,status:"OPEN",resolvedBy:null,resolvedAt:null,createdAt:ts});
  return {success:true,publicId:pid};
});
exports.softDeleteQuestion=onCall(async req=>{
  requireStaff(req);
  const ref=db.doc(`questions/${req.data.questionId}`),s=await ref.get();
  if(!s.exists)throw new HttpsError("not-found","Không tìm thấy câu hỏi.");
  await ref.update({status:"DELETED",deletedAt:ts,deletedBy:req.auth.uid,deleteReason:String(req.data.reason||"Moderator"),updatedAt:ts});
  await db.collection("auditLogs").add({actorId:req.auth.uid,action:"SOFT_DELETE",targetId:ref.id,createdAt:ts});
  return {success:true};
});
exports.restoreQuestion=onCall(async req=>{
  requireStaff(req);
  const ref=db.doc(`questions/${req.data.questionId}`),s=await ref.get();
  if(!s.exists)throw new HttpsError("not-found","Không tìm thấy câu hỏi.");
  await ref.update({status:"OPEN",deletedAt:null,deletedBy:null,deleteReason:null,updatedAt:ts});
  await db.collection("auditLogs").add({actorId:req.auth.uid,action:"RESTORE",targetId:ref.id,createdAt:ts});
  return {success:true};
});
exports.sendMessage=onCall(async req=>{
  requireAuth(req);
  const receiverId=String(req.data.receiverId||""),content=String(req.data.content||"").trim();
  if(!receiverId||!content)throw new HttpsError("invalid-argument","Tin nhắn không hợp lệ.");
  const ref=db.collection("messages").doc();
  await ref.set({senderId:req.auth.uid,receiverId,content,createdAt:ts,isRead:false});
  return {success:true,id:ref.id};
});
