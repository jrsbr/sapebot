export const TELAO_HTML = `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>SarraraAwards ao vivo</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Bebas+Neue&display=swap" rel="stylesheet">
<style>
  :root {
    --red: #e3202d; --red-dark: #8f0d18; --red-deep: #22030a; --white: #ffffff;
  }
  * { box-sizing: border-box; }
  html, body { margin: 0; height: 100%; }
  body {
    background-color: var(--red-deep);
    background-image: radial-gradient(circle at 18% 8%, #9b1220 0%, #4d0710 45%, var(--red-deep) 100%);
    background-size: cover; background-position: center;
    color: var(--white);
    font-family: "Bebas Neue", Impact, "Arial Narrow", sans-serif; letter-spacing: .03em;
    overflow: hidden;
  }
  body::before {
    content: ""; position: fixed; inset: 0; pointer-events: none;
    background: linear-gradient(180deg, rgba(25, 0, 4, .62) 0%, rgba(25, 0, 4, .84) 100%);
  }
  .screen { position: absolute; inset: 0; z-index: 1; display: none; flex-direction: column; padding: 4vh 5vw; }
  .screen.on { display: flex; }
  .sape { color: var(--red); }
  .brand { font-weight: 400; letter-spacing: .04em; font-size: clamp(24px, 2.8vw, 44px); text-shadow: 0 3px 0 rgba(0,0,0,.45); }
  .top { display: flex; align-items: center; justify-content: space-between; gap: 3vw; }
  .counter { font-weight: 400; font-size: clamp(22px, 2.6vw, 40px); }
  .question {
    margin: 3vh 0 3vh; background: var(--white); color: var(--red-dark); border-radius: 18px;
    padding: 2.6vh 3vw; text-align: center; font-weight: 400; line-height: 1.12;
    font-size: clamp(40px, 6vw, 108px); box-shadow: 0 14px 0 var(--red);
  }
  .row { display: flex; align-items: center; justify-content: center; gap: 8vw; flex: 1; min-height: 0; }
  .timer {
    flex: 0 0 auto; width: clamp(200px, 34vh, 400px); height: clamp(200px, 34vh, 400px); border-radius: 50%;
    display: grid; place-items: center; font-weight: 400; font-size: clamp(90px, 16vh, 220px);
    background: conic-gradient(var(--red) var(--p, 100%), rgba(255,255,255,.2) 0);
    position: relative;
  }
  .timer::after { content: ""; position: absolute; inset: 14px; border-radius: 50%; background: var(--red-deep); }
  .timer span { position: relative; z-index: 1; }
  .timer.hurry span { color: #ff8a93; animation: pulse .5s ease-in-out infinite alternate; }
  .votes { text-align: center; font-weight: 400; font-size: clamp(30px, 5vh, 64px); text-shadow: 0 3px 0 rgba(0,0,0,.45); }
  .votes strong { display: block; font-size: clamp(90px, 18vh, 240px); line-height: 1; }
  .faces { display: flex; justify-content: center; gap: 3vw; margin-bottom: 2.4vh; }
  .faces img { width: auto; height: clamp(220px, 52vh, 820px); border-radius: 24px; border: 8px solid var(--white); box-shadow: 0 0 0 8px var(--red), 0 20px 40px rgba(0,0,0,.55); animation: pop .8s cubic-bezier(.2,1.6,.4,1) both; }
  .faces.many img { height: clamp(160px, 34vh, 540px); }
  .roleta { width: clamp(240px, 52vh, 820px); height: clamp(240px, 52vh, 820px); margin: 0 auto 2.4vh; border-radius: 24px; overflow: hidden; background: rgba(0,0,0,.45); border: 8px solid var(--white); box-shadow: 0 0 0 8px var(--red), 0 20px 40px rgba(0,0,0,.55); animation: shake .16s ease-in-out infinite alternate; }
  .roleta img { width: 100%; height: 100%; object-fit: contain; display: block; }
  .drum { animation: pulse .45s ease-in-out infinite alternate; }
  .flash { position: fixed; inset: 0; z-index: 3; background: var(--white); pointer-events: none; animation: flash .8s ease-out forwards; }
  .hint { text-align: center; font-weight: 400; font-size: clamp(22px, 3.2vh, 42px); margin-top: 2vh; text-shadow: 0 2px 0 rgba(0,0,0,.45); }
  .banner {
    align-self: center; text-align: center; background: var(--red); color: var(--white); font-weight: 400;
    letter-spacing: .06em; border-radius: 14px; padding: 1.6vh 3vw; font-size: clamp(28px, 4.6vh, 62px);
    box-shadow: 0 10px 0 var(--red-dark);
  }
  .center { margin: auto; text-align: center; }
  .big { font-weight: 400; font-size: clamp(80px, 14vw, 260px); line-height: 1; text-shadow: 0 10px 0 rgba(0,0,0,.4); }
  .sub { font-weight: 400; font-size: clamp(30px, 4.8vh, 68px); margin-top: 2vh; text-shadow: 0 3px 0 rgba(0,0,0,.45); }
  .winner.multi { font-size: clamp(52px, 6vw, 130px); }
  .winner { font-weight: 400; font-size: clamp(64px, 8.5vw, 170px); line-height: 1.05; color: var(--white); text-shadow: 0 0 40px rgba(227,32,45,.9), 0 10px 0 var(--red-dark); animation: pop .8s cubic-bezier(.2,1.6,.4,1) both; }
  .tag { display: inline-block; background: var(--red); color: var(--white); font-weight: 400; border-radius: 999px; padding: 1vh 2.4vw; font-size: clamp(24px, 4vh, 54px); margin-bottom: 2vh; }
  .podium { margin-top: 5vh; display: flex; flex-direction: column; gap: 1.4vh; align-items: center; font-weight: 400; font-size: clamp(30px, 5vh, 68px); text-shadow: 0 3px 0 rgba(0,0,0,.45); }
  .confetti { position: fixed; z-index: 2; top: -4vh; width: 1.1vw; height: 1.8vw; border-radius: 3px; opacity: .95; animation: fall linear forwards; pointer-events: none; }
  @keyframes fall { to { transform: translateY(110vh) rotate(720deg); } }
  @keyframes pop { from { transform: scale(.3); opacity: 0; } to { transform: scale(1); opacity: 1; } }
  @keyframes shake { from { transform: rotate(-2.5deg) scale(.98); } to { transform: rotate(2.5deg) scale(1.03); } }
  @keyframes flash { from { opacity: .95; } to { opacity: 0; } }
  @keyframes pulse { from { transform: scale(1); } to { transform: scale(1.12); } }
</style>
</head>
<body>
<section id="espera" class="screen on">
  <div class="top"><div class="brand"><span class="sape">Sarrara</span>Awards</div><div></div></div>
  <div class="center">
    <div class="big"><span class="sape">Sarrara</span>Awards</div>
    <div class="sub">Votação ao vivo</div>
    <div class="podium" id="podium"></div>
  </div>
  <div class="banner">VOTAÇÃO DE MALUCO PRA GERAL BEBER SEM PARAR</div>
</section>

<section id="aberta" class="screen">
  <div class="top"><div class="brand"><span class="sape">Sarrara</span>Awards ao vivo</div><div class="counter" id="contador"></div></div>
  <div class="question" id="pergunta"></div>
  <div class="row">
    <div class="timer" id="timer"><span id="segundos"></span></div>
    <div class="votes"><strong id="total">0</strong>votos</div>
  </div>
  <div class="hint">Mande só o nome no WhatsApp do Sapebot. Dá para trocar até acabar o tempo. O resultado só sai no fim.</div>
</section>

<section id="resultado" class="screen">
  <div class="top"><div class="brand"><span class="sape">Sarrara</span>Awards ao vivo</div><div class="counter" id="contador2"></div></div>
  <div class="center">
    <div class="tag" id="categoria"></div>
    <div id="suspense">
      <div class="roleta" id="roleta-box"><img id="roleta" alt=""></div>
      <div class="sub drum">E o vencedor é...</div>
    </div>
    <div id="revelado">
      <div class="faces" id="rostos"></div>
      <div class="winner" id="vencedor"></div>
      <div class="sub" id="placar"></div>
    </div>
  </div>
</section>

<script>
(function () {
  var token = new URLSearchParams(location.search).get('t') || '';
  var state = null;
  var fetchedAt = 0;
  var lastOpen = -1;
  var revealed = -1;
  var spin = null;
  var preloaded = false;
  var REVEAL_MS = 4200;

  function show(id) {
    ['espera', 'aberta', 'resultado'].forEach(function (s) {
      document.getElementById(s).classList.toggle('on', s === id);
    });
  }

  function text(id, value) {
    var el = document.getElementById(id);
    if (el.textContent !== value) el.textContent = value;
  }

  function faceUrl(id) {
    return '/sapeawards/telao/rosto/' + encodeURIComponent(id) + '?t=' + encodeURIComponent(token);
  }

  function hasFace(id) {
    return !!(state && state.rostos && state.rostos.indexOf(id) >= 0);
  }

  function renderFaces(ids) {
    var box = document.getElementById('rostos');
    var withFace = (ids || []).filter(hasFace);
    var key = withFace.join('|');
    if (box.dataset.v === key) return;
    box.dataset.v = key;
    box.innerHTML = '';
    box.classList.toggle('many', withFace.length > 2);
    withFace.forEach(function (id) {
      var img = document.createElement('img');
      img.src = faceUrl(id);
      img.alt = '';
      img.onerror = function () { img.remove(); };
      box.appendChild(img);
    });
  }

  function preload() {
    if (preloaded || !state || !state.rostos) return;
    preloaded = true;
    state.rostos.forEach(function (id) {
      var img = new Image();
      img.src = faceUrl(id);
    });
  }

  function flash() {
    var f = document.createElement('div');
    f.className = 'flash';
    document.body.appendChild(f);
    setTimeout(function () { f.remove(); }, 900);
  }

  function reveal(s, celebrate) {
    spin = null;
    document.getElementById('suspense').style.display = 'none';
    document.getElementById('revelado').style.display = '';
    renderFaces(s.vencedoresIds);
    var el = document.getElementById('vencedor');
    if (s.vencedores.length) {
      el.textContent = joinNames(s.vencedores);
      el.classList.toggle('multi', s.vencedores.length > 1);
      document.getElementById('placar').textContent = (s.vencedores.length > 1 ? 'Empate com ' : '') + s.votosVencedor + (s.votosVencedor === 1 ? ' voto' : ' votos');
    } else {
      el.textContent = 'Ninguém votou';
      el.classList.remove('multi');
      document.getElementById('placar').textContent = '';
    }
    if (celebrate) {
      flash();
      confetti();
    }
  }

  function suspense(s) {
    document.getElementById('revelado').style.display = 'none';
    document.getElementById('suspense').style.display = '';
    var ids = (s.rostos || []).slice();
    var img = document.getElementById('roleta');
    document.getElementById('roleta-box').style.display = ids.length ? '' : 'none';
    var k = Math.floor(Math.random() * Math.max(1, ids.length));
    var delay = 70;
    var elapsed = 0;
    function step() {
      if (ids.length) {
        k = (k + 1) % ids.length;
        img.src = faceUrl(ids[k]);
      }
      elapsed += delay;
      if (elapsed >= REVEAL_MS) return reveal(s, true);
      delay = Math.min(420, delay * 1.09);
      spin = setTimeout(step, delay);
    }
    step();
  }

  function confetti() {
    var palette = ['#e3202d', '#ffffff', '#ff5a66', '#8f0d18', '#ffd1d4'];
    for (var i = 0; i < 140; i++) {
      var c = document.createElement('div');
      c.className = 'confetti';
      c.style.left = Math.random() * 100 + 'vw';
      c.style.background = palette[i % palette.length];
      c.style.animationDuration = 2.6 + Math.random() * 2.4 + 's';
      c.style.animationDelay = Math.random() * 0.8 + 's';
      document.body.appendChild(c);
      setTimeout(function (el) { return function () { el.remove(); }; }(c), 6500);
    }
  }

  function joinNames(names) {
    if (names.length <= 1) return names.join('');
    return names.slice(0, -1).join(', ') + ' e ' + names[names.length - 1];
  }

  function render() {
    if (!state) return;
    var counter = state.total ? state.n + '/' + state.total : '';
    if (state.fase === 'aberta') {
      show('aberta');
      text('contador', counter);
      text('pergunta', state.categoria);
      text('total', String(state.votos));
      lastOpen = state.n;
      if (spin) {
        clearTimeout(spin);
        spin = null;
      }
      preload();
    } else if (state.fase === 'resultado') {
      show('resultado');
      text('contador2', counter);
      text('categoria', state.categoria);
      if (revealed !== state.n) {
        revealed = state.n;
        if (lastOpen === state.n && state.vencedores.length) suspense(state);
        else reveal(state, false);
      }
    } else {
      show('espera');
      var pod = document.getElementById('podium');
      var lines = (state.podio || []).map(function (p) { return p.medalha + ' ' + p.nome + ': ' + p.total; });
      if (pod.dataset.v !== lines.join('|')) {
        pod.dataset.v = lines.join('|');
        pod.innerHTML = '';
        lines.forEach(function (l) {
          var d = document.createElement('div');
          d.textContent = l;
          pod.appendChild(d);
        });
      }
    }
  }

  function tick() {
    if (!state || state.fase !== 'aberta') return;
    var left = Math.max(0, state.restanteMs - (performance.now() - fetchedAt));
    var secs = Math.ceil(left / 1000);
    text('segundos', String(secs));
    var timer = document.getElementById('timer');
    timer.style.setProperty('--p', (state.duracaoMs ? (left / state.duracaoMs) * 100 : 0) + '%');
    timer.classList.toggle('hurry', secs <= 5);
  }

  function load() {
    fetch('/sapeawards/telao/estado?t=' + encodeURIComponent(token), { cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (s) {
        if (!s) return;
        state = s;
        fetchedAt = performance.now();
        render();
        tick();
      })
      .catch(function () {});
  }

  var BG_KEY = 'sapeawards-fundo';
  function applyBg(url) {
    document.body.style.backgroundImage = 'url(' + url + ')';
  }
  function loadBg(file) {
    if (!file || String(file.type).indexOf('image/') !== 0) return;
    var src = URL.createObjectURL(file);
    var img = new Image();
    img.onload = function () {
      var scale = Math.min(1, 1920 / img.width);
      var c = document.createElement('canvas');
      c.width = Math.round(img.width * scale);
      c.height = Math.round(img.height * scale);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      var data = c.toDataURL('image/jpeg', 0.8);
      URL.revokeObjectURL(src);
      applyBg(data);
      try { localStorage.setItem(BG_KEY, data); } catch (e) {}
    };
    img.src = src;
  }
  var saved = null;
  try { saved = localStorage.getItem(BG_KEY); } catch (e) {}
  applyBg(saved || '/sapeawards/telao/fundo.jpg?t=' + encodeURIComponent(token));
  var picker = document.createElement('input');
  picker.type = 'file';
  picker.accept = 'image/*';
  picker.style.display = 'none';
  document.body.appendChild(picker);
  picker.addEventListener('change', function () {
    if (picker.files && picker.files[0]) loadBg(picker.files[0]);
    picker.value = '';
  });
  document.addEventListener('dblclick', function () { picker.click(); });
  document.addEventListener('dragover', function (e) { e.preventDefault(); });
  document.addEventListener('drop', function (e) {
    e.preventDefault();
    if (e.dataTransfer && e.dataTransfer.files[0]) loadBg(e.dataTransfer.files[0]);
  });

  load();
  setInterval(load, 1000);
  setInterval(tick, 200);
})();
</script>
</body>
</html>
`;
