/* Thiên Đạo Firebase bridge
   Keeps the existing UI/API-shaped code while replacing Node/Express with
   Firebase Auth + Firestore + callable Cloud Functions.
*/
(function () {
  const originalFetch = window.fetch.bind(window);
  let fb = null, auth = null, db = null, functions = null;
  let readyResolve;
  window.TDH_READY = new Promise(r => readyResolve = r);

  const cfgScript = document.createElement('script');
  cfgScript.src = './firebase/config.js';
  document.head.appendChild(cfgScript);

  function jsonResponse(payload, status=200) {
    return new Response(JSON.stringify(payload), {
      status, headers: {'Content-Type':'application/json'}
    });
  }
  const num = (s,prefix) => {
    const m = String(s||'').match(new RegExp('^'+prefix+'(\\d+)$'));
    return m ? Number(m[1]) : Number(s);
  };
  const pub = (n,p) => `${p}${String(n).padStart(6,'0')}`;

  async function init() {
    const [appMod, authMod, fsMod, fnMod] = await Promise.all([
      import('https://www.gstatic.com/firebasejs/12.1.0/firebase-app.js'),
      import('https://www.gstatic.com/firebasejs/12.1.0/firebase-auth.js'),
      import('https://www.gstatic.com/firebasejs/12.1.0/firebase-firestore.js'),
      import('https://www.gstatic.com/firebasejs/12.1.0/firebase-functions.js')
    ]);
    if (!window.FIREBASE_CONFIG || /PASTE_/.test(window.FIREBASE_CONFIG.projectId)) {
      console.warn('[Thiên Đạo] Chưa cấu hình Firebase. Hãy sửa firebase/config.js');
      readyResolve(false); return;
    }
    fb = {...appMod, ...authMod, ...fsMod, ...fnMod};
    const app = appMod.initializeApp(window.FIREBASE_CONFIG);
    auth = authMod.getAuth(app);
    db = fsMod.getFirestore(app);
    functions = fnMod.getFunctions(app, 'asia-southeast1');

    const {onAuthStateChanged} = authMod;
    onAuthStateChanged(auth, async user => {
      if (user) {
        try {
          const snap = await fsMod.getDoc(fsMod.doc(db,'users',user.uid));
          if (snap.exists()) {
            window.TDH_USER = {uid:user.uid, ...snap.data()};
            window.TDH_USER.id = num(window.TDH_USER.publicId,'U');
            window.TDH_USER.firebaseUid = user.uid;
            window.currentUser = window.TDH_USER;
            if (typeof window.__TDH_setUser === 'function') window.__TDH_setUser(window.TDH_USER);
            if (typeof window.updateUserUI === 'function') window.updateUserUI();
            if (typeof window.loadQuestions === 'function') window.loadQuestions();
            if (typeof window.loadRankings === 'function') window.loadRankings();
            document.getElementById('loginScreen')?.classList.add('hide');
            document.getElementById('appHeader')?.classList.remove('hide');
            document.getElementById('app')?.classList.remove('hide');
            const w=document.getElementById('welcomeMsg');
            if(w) w.textContent=`Chào mừng trở lại, ${window.TDH_USER.displayName} 👑`;
            const a=document.getElementById('userAvatar');
            if(a) a.textContent=(window.TDH_USER.displayName||'?').charAt(0);
          }
        } catch(e){ console.error('Profile load',e); }
      } else {
        window.TDH_USER=null; window.currentUser=null;
        if (typeof window.__TDH_setUser === 'function') window.__TDH_setUser(null);
        document.getElementById('appHeader')?.classList.add('hide');
        document.getElementById('app')?.classList.add('hide');
        document.getElementById('loginScreen')?.classList.remove('hide');
      }
    });
    window.TDH = {
      auth, db, functions, fb,
      call: async (name,data={}) => {
        const fn=fnMod.httpsCallable(functions,name);
        return (await fn(data)).data;
      },
      refreshProfile: async () => {
        const u=authMod.getAuth().currentUser;
        if(!u) return null;
        const s=await fsMod.getDoc(fsMod.doc(db,'users',u.uid));
        if(!s.exists()) return null;
        window.currentUser={uid:u.uid,firebaseUid:u.uid,...s.data(),id:num(s.data().publicId,'U')};
        if(typeof window.updateUserUI==='function') window.updateUserUI();
        return window.currentUser;
      },
      logout: () => authMod.signOut(auth)
    };
    window.accessToken = 'firebase-auth';
    let stopQuestions=null, stopNotifs=null;
    const startRealtime=()=>{
      try{
        stopQuestions?.();
        const qq=fs.query(fs.collection(db,'questions'),fs.where('status','==','OPEN'),fs.orderBy('createdAt','desc'),fs.limit(50));
        stopQuestions=fs.onSnapshot(qq,snap=>{
          const arr=snap.docs.map(d=>questionOut(d.id,d.data()));
          window.questionsData=arr;
          window.__TDH_setQuestions?.(arr);
          if(typeof window.renderQuestions==='function' && document.getElementById('questions')) window.renderQuestions(arr);
        });
        if(auth.currentUser){
          stopNotifs?.();
          const nq=fs.query(fs.collection(db,'notifications'),fs.where('userId','==',auth.currentUser.uid),fs.orderBy('createdAt','desc'),fs.limit(30));
          stopNotifs=fs.onSnapshot(nq,snap=>{
            const unread=snap.docs.filter(x=>!x.data().isRead).length;
            document.querySelectorAll('.badge').forEach(x=>{x.textContent=unread||'';x.style.display=unread?'block':'none';});
          });
        }
      }catch(e){console.warn('Realtime listener unavailable:',e.message);}
    };
    window.TDH.startRealtime=startRealtime;
    startRealtime();
    readyResolve(true);
  }

  async function api(url, options={}) {
    if(!window.TDH) await window.TDH_READY;
    const u=new URL(url,location.href), path=u.pathname;
    const method=(options.method||'GET').toUpperCase();
    const body=options.body?JSON.parse(options.body):{};
    const fs=fb, authUser=auth.currentUser;

    // AUTH
    if(path.endsWith('/auth/register') && method==='POST'){
      try{
        const cred=await fs.createUserWithEmailAndPassword(auth,body.email,body.password);
        const out=await window.TDH.call('bootstrapUser',{
          uid:cred.user.uid,email:body.email,username:body.username,displayName:body.displayName
        });
        return jsonResponse({success:true,data:{user:out.user,accessToken:'firebase-auth'}});
      }catch(e){ return jsonResponse({success:false,message:e.message},400); }
    }
    if(path.endsWith('/auth/login') && method==='POST'){
      try{
        let email=body.username;
        if(!String(email).includes('@')){
          const q=await fs.getDocs(fs.query(fs.collection(db,'users'),fs.where('username','==',email),fs.limit(1)));
          if(q.empty) return jsonResponse({success:false,message:'Không tìm thấy tài khoản'},404);
          email=q.docs[0].data().email;
        }
        const cred=await fs.signInWithEmailAndPassword(auth,email,body.password);
        const snap=await fs.getDoc(fs.doc(db,'users',cred.user.uid));
        const user={uid:cred.user.uid,firebaseUid:cred.user.uid,...snap.data(),id:num(snap.data().publicId,'U')};
        return jsonResponse({success:true,data:{user,accessToken:'firebase-auth'}});
      }catch(e){ return jsonResponse({success:false,message:'Tài khoản hoặc mật khẩu không đúng'},401); }
    }

    // QUESTIONS
    if(path.endsWith('/questions') && method==='GET'){
      const q=await fs.getDocs(fs.query(fs.collection(db,'questions'),
        fs.where('status','==','OPEN'),fs.orderBy('createdAt','desc'),fs.limit(50)));
      const items=q.docs.map(d=>questionOut(d.id,d.data()));
      return jsonResponse({success:true,data:items});
    }
    if(path.endsWith('/questions') && method==='POST'){
      try { return jsonResponse(await window.TDH.call('createQuestion',body)); }
      catch(e){ return jsonResponse({success:false,message:e.message},400); }
    }
    const qm=path.match(/\/questions\/([^/]+)$/);
    if(qm && method==='GET'){
      const id=qm[1], qdoc=await fs.getDoc(fs.doc(db,'questions',String(id).startsWith('Q')?id:pub(id,'Q')));
      if(!qdoc.exists()) return jsonResponse({success:false,message:'Không tìm thấy câu hỏi'},404);
      const q=questionOut(qdoc.id,qdoc.data());
      return jsonResponse({success:true,data:q});
    }
    const qa=path.match(/\/questions\/([^/]+)\/answers$/);
    if(qa){
      const qid=String(qa[1]).startsWith('Q')?qa[1]:pub(qa[1],'Q');
      if(method==='GET'){
        const q=await fs.getDocs(fs.query(fs.collection(db,'answers'),fs.where('questionId','==',qid),
          fs.orderBy('createdAt','asc'),fs.limit(20)));
        return jsonResponse({success:true,data:q.docs.map(d=>answerOut(d.id,d.data()))});
      }
      if(method==='POST'){
        try{return jsonResponse(await window.TDH.call('submitAnswer',{questionId:qid,content:body.content}));}
        catch(e){return jsonResponse({success:false,message:e.message},400);}
      }
    }

    // ANSWERS
    let m=path.match(/\/answers\/([^/]+)\/vote$/);
    if(m && method==='POST'){try{return jsonResponse(await window.TDH.call('toggleVote',{answerId:toPub(m[1],'A')}));}catch(e){return jsonResponse({success:false,message:e.message},400);}}
    m=path.match(/\/answers\/([^/]+)\/thank$/);
    if(m && method==='POST'){try{return jsonResponse(await window.TDH.call('toggleThank',{answerId:toPub(m[1],'A')}));}catch(e){return jsonResponse({success:false,message:e.message},400);}}
    m=path.match(/\/answers\/([^/]+)\/votes$/);
    if(m && method==='GET') return jsonResponse({success:true,data:await listReactions('votes',toPub(m[1],'A'))});
    m=path.match(/\/answers\/([^/]+)\/thanks$/);
    if(m && method==='GET') return jsonResponse({success:true,data:await listReactions('thanks',toPub(m[1],'A'))});
    m=path.match(/\/answers\/([^/]+)\/best$/);
    if(m && method==='POST'){try{return jsonResponse(await window.TDH.call('selectBest',{answerId:toPub(m[1],'A')}));}catch(e){return jsonResponse({success:false,message:e.message},400);}}

    // VERIFIED ANSWERS
    if(path.endsWith('/answers/verified') && method==='GET'){
      const subject=u.searchParams.get('subject')||'';
      const q=await fs.getDocs(fs.query(fs.collection(db,'answers'),fs.where('isVerified','==',true),fs.limit(50)));
      let arr=q.docs.map(d=>answerOut(d.id,d.data()));
      if(subject) arr=arr.filter(a=>a.subject===subject || a.questionSubject===subject);
      return jsonResponse({success:true,data:arr});
    }

    // USERS
    m=path.match(/\/users\/([^/]+)$/);
    if(m && method==='GET'){
      const pid=toPub(m[1],'U'), q=await fs.getDocs(fs.query(fs.collection(db,'users'),fs.where('publicId','==',pid),fs.limit(1)));
      if(q.empty)return jsonResponse({success:false,message:'Không tìm thấy user'},404);
      const u={uid:q.docs[0].id,...q.docs[0].data(),id:num(pid,'U')};
      return jsonResponse({success:true,data:u});
    }
    m=path.match(/\/users\/([^/]+)\/verified-answers$/);
    if(m && method==='GET'){
      const pid=toPub(m[1],'U'), q=await fs.getDocs(fs.query(fs.collection(db,'answers'),fs.where('authorPublicId','==',pid),fs.where('isVerified','==',true),fs.limit(50)));
      return jsonResponse({success:true,data:q.docs.map(d=>answerOut(d.id,d.data()))});
    }

    // RANKINGS
    if(path.endsWith('/rankings')){
      const q=await fs.getDocs(fs.query(fs.collection(db,'users'),fs.orderBy('exp','desc'),fs.limit(50)));
      return jsonResponse({success:true,data:q.docs.map(d=>({...d.data(),id:num(d.data().publicId,'U'),firebaseUid:d.id}))});
    }

    // NOTIFICATIONS
    if(path.endsWith('/notifications') && method==='GET'){
      if(!authUser)return jsonResponse({success:false,message:'Đăng nhập để xem thông báo'},401);
      const q=await fs.getDocs(fs.query(fs.collection(db,'notifications'),fs.where('userId','==',authUser.uid),fs.orderBy('createdAt','desc'),fs.limit(30)));
      return jsonResponse({success:true,data:q.docs.map(d=>({...d.data(),id:d.id,content:d.data().message||d.data().content||''}))});
    }

    // CHILL
    if(path.endsWith('/chill/items') && method==='GET'){
      const q=await fs.getDocs(fs.query(fs.collection(db,'chillItems'),fs.where('enabled','==',true),fs.limit(50)));
      return jsonResponse({success:true,data:q.docs.map(d=>({...d.data(),id:d.id}))});
    }
    if(path.endsWith('/chill/buy') && method==='POST'){
      try{return jsonResponse(await window.TDH.call('buyChill',body));}catch(e){return jsonResponse({success:false,message:e.message},400);}
    }

    // ADMIN
    if(path.endsWith('/admin/users') && method==='GET'){
      try{return jsonResponse(await window.TDH.call('adminListUsers',{}));}catch(e){return jsonResponse({success:false,message:e.message},403);}
    }
    m=path.match(/\/admin\/users\/([^/]+)\/exp$/);
    if(m && method==='PATCH'){
      try{return jsonResponse(await window.TDH.call('adminAdjustExp',{publicId:toPub(m[1],'U'),amount:Number(body.amount),reason:body.reason||'Admin'}));}catch(e){return jsonResponse({success:false,message:e.message},403);}
    }

    // REPORTS / MODERATION
    if(path.endsWith('/reports') && method==='POST'){
      try{return jsonResponse(await window.TDH.call('createReport',body));}
      catch(e){return jsonResponse({success:false,message:e.message},400);}
    }
    if(path.endsWith('/messages') && method==='POST'){
      try{return jsonResponse(await window.TDH.call('sendMessage',body));}
      catch(e){return jsonResponse({success:false,message:e.message},400);}
    }

    // SEARCH — bounded client-side search to avoid a second search service.
    m=path.match(/\/search\/(suggest|questions|advanced)$/);
    if(m){
      const query=(u.searchParams.get('q')||'').toLowerCase();
      const q=await fs.getDocs(fs.query(fs.collection(db,'questions'),fs.where('status','==','OPEN'),fs.orderBy('createdAt','desc'),fs.limit(50)));
      const arr=q.docs.map(d=>questionOut(d.id,d.data())).filter(x=>
        !query || `${x.title} ${x.content} ${x.subject} ${(x.tags||[]).join(' ')}`.toLowerCase().includes(query));
      if(m[1]==='suggest') return jsonResponse({success:true,data:arr.slice(0,8).map(x=>x.title)});
      return jsonResponse({success:true,data:{items:arr,total:arr.length}});
    }

    return originalFetch(url,options);
  }

  function toPub(v,p){ return String(v).startsWith(p)?String(v):pub(v,p); }
  function questionOut(id,d){return {...d,id:num(d.publicId||id,'Q'),publicId:d.publicId||id,authorId:num(d.authorPublicId,'U'),authorPublicId:d.authorPublicId};}
  function answerOut(id,d){return {...d,id:num(d.publicId||id,'A'),publicId:d.publicId||id,authorId:num(d.authorPublicId,'U'),authorPublicId:d.authorPublicId};}

  async function listReactions(kind,answerId){
    const q=await fs.getDocs(fs.query(fs.collection(db,kind),fs.where('answerId','==',answerId),fs.limit(100)));
    const out=[];
    for(const d of q.docs){const u=await fs.getDoc(fs.doc(db,'users',d.data().userId));if(u.exists())out.push({...u.data(),id:num(u.data().publicId,'U'),firebaseUid:u.id});}
    return out;
  }

  const oldFetch=window.fetch;
  window.fetch=async function(url,options){ try{return await api(url,options||{});}catch(e){console.error('[Firebase API]',e);return jsonResponse({success:false,message:e.message||'Firebase error'},500);} };
  init();
})();
