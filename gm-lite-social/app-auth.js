import { createClient } from "https://esm.sh/@supabase/supabase-js@2.58.0";

let supabase = null;
let currentUser = null;
let activePeer = null;
let activeChannel = null;
let authMode = "signin";
let pendingVerificationEmail = "";

const byId = (id) => document.getElementById(id);
const escapeText = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
}[c]));

function openFullScreen(content) {
  byId("sheet").innerHTML = content;
  byId("modal").classList.add("show", "fullscreen");
}
function closeFullScreen() {
  byId("modal").classList.remove("fullscreen");
  byId("modal").classList.remove("show");
}
window.closeFull = closeFullScreen;
window.closeModal = closeFullScreen;

function authStatus(message) {
  const target = byId("gmAccountStatus");
  if (target) target.textContent = message;
}


function profileGate(signedIn){
 const gate=byId("profileAuthGate"),content=byId("profileContent");
 if(gate)gate.style.display=signedIn?"none":"grid";
 if(content)content.style.display=signedIn?"block":"none";
}
async function loadOwnProfile(){
 if(!currentUser){profileGate(false);const grid=byId("videoGrid");if(grid)grid.replaceChildren();return}

 if(!currentUser||!supabase){profileGate(false);return}
 profileGate(true);
 let result=await supabase.from("profiles").select("id,username,display_name,avatar_url").eq("id",currentUser.id).maybeSingle();
 if(result.error){authStatus("Profile could not load: "+result.error.message);return}
 let profile=result.data;
 if(!profile){
  let username=String(currentUser.user_metadata?.username||"").toLowerCase();
  if(!/^[a-z0-9_]{3,24}$/.test(username))username="gm_"+currentUser.id.replace(/-/g,"").slice(0,16);
  const display=String(currentUser.user_metadata?.display_name||username);
  const created=await supabase.from("profiles").upsert({id:currentUser.id,username,display_name:display},{onConflict:"id"}).select("id,username,display_name,avatar_url").single();
  if(created.error){authStatus("Your account is signed in, but profile setup needs attention: "+created.error.message);return}
  profile=created.data;
 }
 const displayName=profile.display_name||profile.username;
 if(byId("profileDisplayName"))byId("profileDisplayName").textContent=displayName;
 if(byId("profileAvatar"))byId("profileAvatar").textContent=(displayName.trim()[0]||"G").toUpperCase();
 if(byId("profileUsername"))byId("profileUsername").textContent="@"+profile.username;
 if(byId("profileEmail"))byId("profileEmail").textContent=currentUser.email||"";
 if(byId("profileBio"))byId("profileBio").textContent="Your personal G.M LITE creator profile.";
 if(byId("profileAuthGate"))byId("profileAuthGate").style.display="none";
 if(byId("profileContent"))byId("profileContent").style.display="block";
 await loadOwnVideos();
}
window.gmRequireProfile=()=>{if(!currentUser){window.authModal();return false}return true};


async function loadOwnVideos(){
 if(!currentUser||!supabase)return;
 const grid=byId("videoGrid"),stream=byId("feedStream");
 if(!grid)return;
 grid.replaceChildren();
 if(stream)stream.querySelectorAll("[data-user-video]").forEach(el=>el.remove());
 const result=await supabase.from("video_posts").select("id,storage_path,caption,original_name,created_at").eq("user_id",currentUser.id).order("created_at",{ascending:false});
 if(result.error){authStatus("Your videos could not load: "+result.error.message);return}
 byId("count").textContent=String(result.data.length);
 for(const post of result.data){
  const signed=await supabase.storage.from("gm-lite-videos").createSignedUrl(post.storage_path,3600);
  if(signed.error)continue;
  const tile=document.createElement("div");tile.className="tile";
  const thumb=document.createElement("video");thumb.src=signed.data.signedUrl;thumb.muted=true;thumb.playsInline=true;thumb.preload="metadata";tile.append(thumb);
  const label=document.createElement("small");label.textContent="▶ "+(post.caption||post.original_name);tile.append(label);
  grid.append(tile);
  if(stream){
   const item=document.createElement("div");item.className="feed";item.dataset.userVideo="true";
   const video=document.createElement("video");video.src=signed.data.signedUrl;video.playsInline=true;video.loop=true;video.muted=true;
   const copy=document.createElement("div");copy.className="copy";
   const title=document.createElement("b");title.textContent=byId("profileUsername")?.textContent||"Your creator profile";
   const caption=document.createElement("div");caption.textContent=post.caption||post.original_name;copy.append(title,caption);
   item.append(video,copy);stream.append(item);
  }
 }
 const empty=byId("feedEmpty");if(empty)empty.style.display=result.data.length?"none":"grid";
}
window.gmUploadVideos=async(files,caption)=>{
 if(!currentUser||!supabase){window.authModal();return false}
 const list=Array.from(files||[]).filter(f=>f.type.startsWith("video/"));
 if(!list.length)return false;
 for(const file of list){
  const safe=file.name.replace(/[^a-zA-Z0-9._-]/g,"_");
  const path=currentUser.id+"/"+crypto.randomUUID()+"-"+safe;
  const uploaded=await supabase.storage.from("gm-lite-videos").upload(path,file,{contentType:file.type,upsert:false});
  if(uploaded.error){toast("Video upload failed: "+uploaded.error.message);return false}
  const record=await supabase.from("video_posts").insert({user_id:currentUser.id,storage_path:path,caption:caption||"",original_name:file.name});
  if(record.error){await supabase.storage.from("gm-lite-videos").remove([path]);toast("Video record failed: "+record.error.message);return false}
 }
 await loadOwnVideos();return true;
};

function renderAuth() {
  if (currentUser) {
    openFullScreen(
      '<div class="fullscreen-head"><h2>Your G.M LITE account</h2><button class="fullscreen-close" id="gmClose">×</button></div>' +
      '<div class="auth-panel"><p class="account-state">' + escapeText(currentUser.email || currentUser.id) +
      '</p><button class="pill dark" id="gmSignOut">Sign out</button></div>'
    );
    byId("gmClose").onclick = closeFullScreen;
    byId("gmSignOut").onclick = async () => {
      const result = await supabase.auth.signOut();
      if (result.error) authStatus(result.error.message);
      else closeFullScreen();
    };
    return;
  }
  if (pendingVerificationEmail) {
    openFullScreen(
      '<div class="fullscreen-head"><h2>Verify your email</h2><button class="fullscreen-close" id="gmClose">×</button></div>' +
      '<div class="auth-panel"><h3>Check your inbox</h3><p class="muted">GOODY INTEL COMPANY sent a 6-digit G.M LITE account verification code to <b>' + escapeText(pendingVerificationEmail) + '</b>. Enter it below to confirm this email address.</p>' +
      '<label for="gmOtp">6-digit verification code</label><input id="gmOtp" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="000000" style="font-size:26px;letter-spacing:10px;text-align:center">' +
      '<div id="gmAccountStatus" class="account-state">Open the email from GOODY INTEL COMPANY and enter the six digits. For security, use the code promptly.</div><button class="pill green" id="gmVerifyOtp">Verify email</button><button class="pill dark" id="gmResendOtp">Resend code</button><button class="pill dark" id="gmBackAuth">Back to sign in</button></div>'
    );
    byId("gmClose").onclick=closeFullScreen;
    byId("gmBackAuth").onclick=()=>{pendingVerificationEmail="";authMode="signin";renderAuth()};
    byId("gmVerifyOtp").onclick=async()=>{
      const token=byId("gmOtp").value.trim();
      if(!/^\\d{6}$/.test(token))return authStatus("Enter all 6 digits from your email.");
      authStatus("Verifying your email…");
      const result=await supabase.auth.verifyOtp({email:pendingVerificationEmail,token,type:"signup"});
      if(result.error)return authStatus(result.error.message);
      pendingVerificationEmail="";
      closeFullScreen();
      await loadOwnProfile();
      toast("Email verified. Welcome to G.M LITE!");
    };
    byId("gmResendOtp").onclick=async()=>{
      authStatus("Sending a new code…");
      const result=await supabase.auth.resend({type:"signup",email:pendingVerificationEmail});
      authStatus(result.error?result.error.message:"A new verification email has been requested. Check your inbox.");
    };
    return;
  }
  openFullScreen(
    '<div class="fullscreen-head"><h2>G.M LITE</h2><button class="fullscreen-close" id="gmClose">×</button></div>' +
    '<div class="auth-panel"><h3>' + (authMode === "signin" ? "Welcome back" : "Create your account") +
    '</h3><p class="muted">Sign in to your real G.M LITE account. Your profile stays linked to this account.</p><div id="gmAccountStatus" class="account-state">Secure account access</div>' +
    (authMode === "signup" ? '<input id="gmUsername" autocomplete="username" placeholder="Username (3–24 letters, numbers or _)">' : '') +
    '<input id="gmEmail" type="email" autocomplete="email" placeholder="Email address">' +
    '<input id="gmPassword" type="password" autocomplete="' + (authMode === "signin" ? "current-password" : "new-password") + '" placeholder="Password (at least 8 characters)">' +
    '<button class="pill green" id="gmSubmitAuth">' + (authMode === "signin" ? "Sign in" : "Create account") + '</button>' +
    '<div class="auth-divider">OR CONTINUE WITH</div><button class="pill dark" id="gmGoogle">Continue with Google</button><button class="pill dark" id="gmApple">Continue with Apple</button>' +
    '<button class="pill dark" id="gmSwitchAuth">' + (authMode === "signin" ? "Create a new account" : "I already have an account") + '</button>' +
    (authMode === "signin" ? '<button class="pill dark" id="gmReset">Forgot password?</button>' : '') + '</div>'
  );
  byId("gmClose").onclick = closeFullScreen;
  byId("gmSwitchAuth").onclick = () => { authMode = authMode === "signin" ? "signup" : "signin"; renderAuth(); };
  for(const [id,provider] of [["gmGoogle","google"],["gmApple","apple"]]){
    byId(id).onclick=async()=>{
      authStatus("Connecting to "+(provider==="google"?"Google":"Apple")+"…");
      const result=await supabase.auth.signInWithOAuth({provider,options:{redirectTo:location.origin+location.pathname}});
      if(result.error)authStatus(result.error.message);
    };
  }
  byId("gmSubmitAuth").onclick = async () => {
    const email = byId("gmEmail").value.trim();
    const password = byId("gmPassword").value;
    const username = byId("gmUsername")?.value.trim().toLowerCase();
    if (!email || password.length < 8) return authStatus("Enter a valid email and a password of at least 8 characters.");
    if (authMode === "signup" && !/^[a-z0-9_]{3,24}$/.test(username || "")) {
      return authStatus("Username must be 3–24 characters: letters, numbers or underscore.");
    }
    authStatus("Connecting securely…");
    if(authMode==="signup"){
      const result=await supabase.auth.signUp({email,password,options:{data:{username,display_name:username}}});
      if(result.error)return authStatus(result.error.message);
      if(result.data.session){closeFullScreen();await loadOwnProfile();return}
      pendingVerificationEmail=email;
      renderAuth();
      return;
    }
    const result=await supabase.auth.signInWithPassword({email,password});
    if(result.error)return authStatus(result.error.message);
    closeFullScreen();
    await loadOwnProfile();
  };
  if (byId("gmReset")) byId("gmReset").onclick = async () => {
    const email = byId("gmEmail").value.trim();
    if (!email) return authStatus("Enter your email address first.");
    const result = await supabase.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname });
    authStatus(result.error ? result.error.message : "Password recovery email requested.");
  };
}
window.authModal = () => {
  if (!supabase) {
    openFullScreen('<div class="fullscreen-head"><h2>Connect G.M LITE</h2><button class="fullscreen-close" onclick="closeFull()">×</button></div>' +
      '<div class="auth-panel"><h3>Supabase connection unavailable</h3><p class="muted">G.M LITE could not load its secure account configuration. Please reload the hosted app or contact support. Do not enter account details on localhost.</p></div>');
    return;
  }
  renderAuth();
};

function renderConversationList(messages, profiles) {
  const root = byId("inboxContent");
  root.replaceChildren();
  if (!messages.length) {
    root.innerHTML = '<div class="message-empty">No conversations yet.<br>Use “Custom message” to start one.</div>';
    return;
  }
  const latest = new Map();
  for (const message of messages) {
    const peerId = message.sender_id === currentUser.id ? message.recipient_id : message.sender_id;
    if (!latest.has(peerId)) latest.set(peerId, message);
  }
  for (const [peerId, message] of latest) {
    const profile = profiles.get(peerId) || {};
    const name = profile.display_name || profile.username || "G.M LITE user";
    const button = document.createElement("button");
    button.className = "conversation";
    button.style.cssText = "width:100%;text-align:left;background:transparent;color:white";
    const avatar = document.createElement("div");
    avatar.className = "avatar";
    avatar.textContent = (name[0] || "G").toUpperCase();
    const info = document.createElement("div");
    info.className = "conversation-info";
    const title = document.createElement("b");
    title.textContent = name;
    const preview = document.createElement("small");
    preview.textContent = message.body.slice(0, 90);
    info.append(title, preview);
    button.append(avatar, info);
    button.onclick = () => window.openChat(name, peerId);
    root.append(button);
  }
}

async function loadInbox() {
  const root = byId("inboxContent");
  if (!root) return;
  if (!currentUser || !supabase) {
    root.innerHTML = '<div class="message-empty">Sign in to see private conversations.<br><button class="pill green" onclick="authModal()">Sign in</button></div>';
    return;
  }
  const result = await supabase.from("messages").select("id,sender_id,recipient_id,body,created_at")
    .or("sender_id.eq." + currentUser.id + ",recipient_id.eq." + currentUser.id)
    .order("created_at", { ascending: false }).limit(250);
  if (result.error) {
    root.textContent = "Inbox unavailable: " + result.error.message;
    return;
  }
  const peerIds = [...new Set(result.data.map(m => m.sender_id === currentUser.id ? m.recipient_id : m.sender_id))];
  if (!peerIds.length) return renderConversationList([], new Map());
  const profiles = await supabase.from("profiles").select("id,username,display_name").in("id", peerIds);
  renderConversationList(result.data, new Map((profiles.data || []).map(p => [p.id, p])));
}
window.loadInbox = loadInbox;

window.newMessageModal = () => {
  if (!currentUser) return window.authModal();
  openFullScreen('<div class="fullscreen-head"><h2>New custom message</h2><button class="fullscreen-close" id="gmComposeClose">×</button></div>' +
    '<div class="auth-panel"><p class="muted">Send a private message to a G.M LITE username.</p>' +
    '<input id="gmToUser" placeholder="@username" autocomplete="off">' +
    '<textarea id="gmFirstMessage" placeholder="Write your custom message…" rows="5"></textarea>' +
    '<button class="pill green" id="gmStartMessage">Send message</button><p id="gmComposeStatus" class="muted"></p></div>');
  byId("gmComposeClose").onclick = closeFullScreen;
  byId("gmStartMessage").onclick = async () => {
    const username = byId("gmToUser").value.trim().replace(/^@/, "").toLowerCase();
    const body = byId("gmFirstMessage").value.trim();
    const status = byId("gmComposeStatus");
    if (!username || !body) return status.textContent = "Enter a username and message.";
    const profile = await supabase.from("profiles").select("id,username,display_name").eq("username", username).maybeSingle();
    if (profile.error || !profile.data) return status.textContent = "Username not found. The recipient must have a G.M LITE account.";
    if (profile.data.id === currentUser.id) return status.textContent = "You cannot message your own account.";
    const sent = await supabase.from("messages").insert({ sender_id: currentUser.id, recipient_id: profile.data.id, body });
    if (sent.error) return status.textContent = "Message not sent: " + sent.error.message;
    closeFullScreen();
    await window.openChat(profile.data.display_name || profile.data.username, profile.data.id);
    await loadInbox();
  };
};

async function loadChatMessages() {
  if (!activePeer) return;
  const result = await supabase.from("messages").select("id,sender_id,recipient_id,body,created_at")
    .or("and(sender_id.eq." + currentUser.id + ",recipient_id.eq." + activePeer.id + "),and(sender_id.eq." + activePeer.id + ",recipient_id.eq." + currentUser.id + ")")
    .order("created_at", { ascending: true }).limit(300);
  const root = byId("gmChatMessages");
  if (!root) return;
  if (result.error) return root.textContent = result.error.message;
  root.replaceChildren();
  if (!result.data.length) {
    const empty = document.createElement("p");
    empty.className = "muted";
    empty.textContent = "This is the start of your conversation.";
    root.append(empty);
  }
  for (const message of result.data) {
    const bubble = document.createElement("div");
    bubble.className = "chat-bubble" + (message.sender_id === currentUser.id ? " mine" : "");
    bubble.textContent = message.body;
    const meta = document.createElement("div");
    meta.className = "message-meta";
    meta.textContent = new Date(message.created_at).toLocaleString();
    bubble.append(meta);
    root.append(bubble);
  }
  root.scrollTop = root.scrollHeight;
  await supabase.from("messages").update({ read_at: new Date().toISOString() })
    .eq("recipient_id", currentUser.id).eq("sender_id", activePeer.id).is("read_at", null);
}

window.openChat = async (name, peerId) => {
  if (!currentUser) return window.authModal();
  if (!peerId) return toast("Choose a registered G.M LITE account to start a private chat.");
  activePeer = { id: peerId, name };
  openFullScreen('<div class="fullscreen-head"><div><h2 id="gmChatTitle"></h2><div class="muted">Private conversation</div></div><button class="fullscreen-close" id="gmChatClose">×</button></div>' +
    '<div class="fullscreen-chat-body"><div id="gmChatMessages" class="fullscreen-chat-messages"><p class="muted">Loading messages…</p></div>' +
    '<div class="fullscreen-composer"><input id="gmChatInput" placeholder="Write a custom message…" maxlength="4000">' +
    '<button id="gmSendMessage">Send</button></div></div>');
  byId("gmChatTitle").textContent = name;
  byId("gmChatClose").onclick = closeFullScreen;
  byId("gmSendMessage").onclick = window.gmSendMessage;
  byId("gmChatInput").onkeydown = e => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); window.gmSendMessage(); } };
  await loadChatMessages();
  if (activeChannel) await supabase.removeChannel(activeChannel);
  activeChannel = supabase.channel("gm-chat-" + [currentUser.id, peerId].sort().join("-"))
    .on("postgres_changes", { event: "INSERT", schema: "public", table: "messages" }, payload => {
      const m = payload.new;
      if ((m.sender_id === currentUser.id && m.recipient_id === peerId) ||
          (m.sender_id === peerId && m.recipient_id === currentUser.id)) loadChatMessages();
    }).subscribe();
};

window.gmSendMessage = async () => {
  const input = byId("gmChatInput");
  const body = input?.value.trim();
  if (!body || !activePeer) return;
  const result = await supabase.from("messages").insert({ sender_id: currentUser.id, recipient_id: activePeer.id, body });
  if (result.error) return toast("Message not sent: " + result.error.message);
  input.value = "";
  await loadChatMessages();
  await loadInbox();
};

window.inboxTab = (button, tab) => {
  document.querySelectorAll("#inbox .tabs button").forEach(el => el.classList.remove("on"));
  button.classList.add("on");
  if (tab === "Messages") loadInbox();
  else byId("inboxContent").innerHTML = '<div class="message-empty">Account activity notifications will appear here when notification delivery is configured.</div>';
};

async function initializeSupabase() {
  try {
    const response = await fetch("/api/config", { cache: "no-store" });
    const config = await response.json();
    if (!response.ok || !config.url || !config.anonKey) {
      const message=config.message||"Supabase configuration is missing.";
      const status=byId("gmAccountStatus");if(status)status.textContent=message;
      profileGate(false);return;
    }
    supabase = createClient(config.url, config.anonKey, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
    });
    const session = await supabase.auth.getSession();
    currentUser = session.data.session?.user || null;
    await loadOwnProfile();
    supabase.auth.onAuthStateChange(async (_event, nextSession) => {
      currentUser = nextSession?.user || null;
      await loadOwnProfile();
      await loadInbox();
    });
    await loadInbox();
  } catch (error) {
    console.error("G.M LITE Supabase initialization failed", error);
  }
}
initializeSupabase();
