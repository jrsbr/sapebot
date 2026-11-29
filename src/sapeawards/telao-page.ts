export const TELAO_HTML = `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>SapeAwards ao vivo</title>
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
  .row { display: flex; gap: 3vw; flex: 1; min-height: 0; }
  .timer {
    flex: 0 0 auto; width: clamp(120px, 15vh, 220px); height: clamp(120px, 15vh, 220px); border-radius: 50%;
    display: grid; place-items: center; font-weight: 400; font-size: clamp(56px, 9vh, 124px);
    background: conic-gradient(var(--red) var(--p, 100%), rgba(255,255,255,.2) 0);
    position: relative;
  }
  .timer::after { content: ""; position: absolute; inset: 10px; border-radius: 50%; background: var(--red-deep); }
  .timer span { position: relative; z-index: 1; }
  .timer.hurry span { color: #ff8a93; animation: pulse .5s ease-in-out infinite alternate; }
  .side { display: flex; flex-direction: column; align-items: center; gap: 2vh; }
  .votes { text-align: center; font-weight: 400; font-size: clamp(24px, 3.2vh, 44px); }
  .votes strong { display: block; font-size: clamp(52px, 9vh, 124px); line-height: 1; }
  .bars { flex: 1; display: flex; flex-direction: column; gap: 1.2vh; justify-content: flex-start; min-width: 0; }
  .bar { position: relative; height: clamp(34px, 6.4vh, 76px); border-radius: 12px; background: rgba(255,255,255,.14); overflow: hidden; }
  .fill { position: absolute; inset: 0 auto 0 0; width: 0; border-radius: 12px; background: var(--red); transition: width .7s cubic-bezier(.2,.9,.3,1.2); }
  .bar.lead .fill { background: var(--white); }
  .label { position: absolute; inset: 0; display: flex; align-items: center; justify-content: space-between; padding: 0 1.6vw; font-weight: 400; font-size: clamp(24px, 4vh, 54px); text-shadow: 0 2px 0 rgba(0,0,0,.3); }
  .bar.lead .label { color: var(--red-dark); text-shadow: none; }
  .avatar { position: absolute; left: 0; top: 0; height: 100%; aspect-ratio: 1; object-fit: contain; background: rgba(0,0,0,.45); z-index: 1; border-radius: 12px 0 0 12px; }
  .bar.has-face .label { padding-left: calc(clamp(34px, 6.4vh, 76px) + 1.2vw); }
  .faces { display: flex; justify-content: center; gap: 3vw; margin-bottom: 2.4vh; }
  .faces img { width: auto; height: clamp(160px, 30vh, 380px); border-radius: 24px; border: 8px solid var(--white); box-shadow: 0 0 0 8px var(--red), 0 20px 40px rgba(0,0,0,.55); animation: pop .8s cubic-bezier(.2,1.6,.4,1) both; }
  .empty { margin: auto; text-align: center; font-weight: 400; font-size: clamp(30px, 5vh, 68px); }
  .hint { text-align: center; font-weight: 400; font-size: clamp(22px, 3.2vh, 42px); margin-top: 2vh; text-shadow: 0 2px 0 rgba(0,0,0,.45); }
  .banner {
    align-self: center; text-align: center; background: var(--red); color: var(--white); font-weight: 400;
    letter-spacing: .06em; border-radius: 14px; padding: 1.6vh 3vw; font-size: clamp(28px, 4.6vh, 62px);
    box-shadow: 0 10px 0 var(--red-dark);
  }
  .center { margin: auto; text-align: center; }
  .big { font-weight: 400; font-size: clamp(80px, 14vw, 260px); line-height: 1; text-shadow: 0 10px 0 rgba(0,0,0,.4); }
  .sub { font-weight: 400; font-size: clamp(30px, 4.8vh, 68px); margin-top: 2vh; text-shadow: 0 3px 0 rgba(0,0,0,.45); }
  .winner.multi { font-size: clamp(56px, 7vw, 150px); }
  .winner { font-weight: 400; font-size: clamp(80px, 13vw, 240px); line-height: 1.05; color: var(--white); text-shadow: 0 0 40px rgba(227,32,45,.9), 0 10px 0 var(--red-dark); animation: pop .8s cubic-bezier(.2,1.6,.4,1) both; }
  .tag { display: inline-block; background: var(--red); color: var(--white); font-weight: 400; border-radius: 999px; padding: 1vh 2.4vw; font-size: clamp(24px, 4vh, 54px); margin-bottom: 3vh; }
  .podium { margin-top: 5vh; display: flex; flex-direction: column; gap: 1.4vh; align-items: center; font-weight: 400; font-size: clamp(30px, 5vh, 68px); text-shadow: 0 3px 0 rgba(0,0,0,.45); }
  .confetti { position: fixed; z-index: 2; top: -4vh; width: 1.1vw; height: 1.8vw; border-radius: 3px; opacity: .95; animation: fall linear forwards; pointer-events: none; }
  @keyframes fall { to { transform: translateY(110vh) rotate(720deg); } }
  @keyframes pop { from { transform: scale(.3); opacity: 0; } to { transform: scale(1); opacity: 1; } }
  @keyframes pulse { from { transform: scale(1); } to { transform: scale(1.12); } }
</style>
</head>
<body>
<section id="espera" class="screen on">
  <div class="top"><div class="brand"><span class="sape">Sape</span>Awards</div><div></div></div>
  <div class="center">
    <div class="big"><span class="sape">Sape</span>Awards</div>
    <div class="sub">Votação ao vivo</div>
    <div class="podium" id="podium"></div>
  </div>
  <div class="banner">VOTAÇÃO DE MALUCO PRA GERAL BEBER SEM PARAR</div>
</section>

<section id="aberta" class="screen">
  <div class="top"><div class="brand"><span class="sape">Sape</span>Awards ao vivo</div><div class="counter" id="contador"></div></div>
  <div class="question" id="pergunta"></div>
  <div class="row">
    <div class="side">
      <div class="timer" id="timer"><span id="segundos"></span></div>
      <div class="votes"><strong id="total">0</strong>votos</div>
    </div>
    <div class="bars" id="barras"></div>
  </div>
  <div class="hint">Mande só o nome no WhatsApp do Sapebot. Dá para trocar até acabar o tempo.</div>
</section>

<section id="resultado" class="screen">
  <div class="top"><div class="brand"><span class="sape">Sape</span>Awards ao vivo</div><div class="counter" id="contador2"></div></div>
  <div class="center">
    <div class="tag" id="categoria"></div>
    <div class="faces" id="rostos"></div>
    <div class="winner" id="vencedor"></div>
    <div class="sub" id="placar"></div>
  </div>
  <div class="bars" id="barras2" style="flex:0 0 auto; max-height:34vh; overflow:hidden"></div>
</section>

<script>
(function () {
  var token = new URLSearchParams(location.search).get('t') || '';
  var state = null;
  var fetchedAt = 0;
  var celebrated = -1;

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
    withFace.forEach(function (id) {
      var img = document.createElement('img');
      img.src = faceUrl(id);
      img.alt = '';
      img.onerror = function () { img.remove(); };
      box.appendChild(img);
    });
  }

  function renderBars(containerId, bars) {
    var box = document.getElementById(containerId);
    var max = bars.reduce(function (m, b) { return Math.max(m, b.votos); }, 0) || 1;
    var keep = {};
    bars.forEach(function (b, i) {
      var key = 'bar-' + containerId + '-' + (b.id || b.nome);
      keep[key] = true;
      var row = document.getElementById(key);
      if (!row) {
        row = document.createElement('div');
        row.className = 'bar';
        row.id = key;
        var fill = document.createElement('div');
        fill.className = 'fill';
        var label = document.createElement('div');
        label.className = 'label';
        var name = document.createElement('span');
        var count = document.createElement('span');
        label.appendChild(name);
        label.appendChild(count);
        row.appendChild(fill);
        row.appendChild(label);
        name.textContent = b.nome;
        if (b.id && hasFace(b.id)) {
          var face = document.createElement('img');
          face.className = 'avatar';
          face.alt = '';
          face.src = faceUrl(b.id);
          face.onerror = function () { face.remove(); row.classList.remove('has-face'); };
          row.appendChild(face);
          row.classList.add('has-face');
        }
      }
      box.appendChild(row);
      row.classList.toggle('lead', i === 0);
      row.children[0].style.width = Math.max(6, Math.round((b.votos / max) * 100)) + '%';
      row.querySelector('.label').children[1].textContent = String(b.votos);
    });
    Array.prototype.slice.call(box.children).forEach(function (el) {
      if (!keep[el.id]) box.removeChild(el);
    });
    if (bars.length === 0) {
      var empty = document.createElement('div');
      empty.className = 'empty';
      empty.id = 'empty-' + containerId;
      empty.textContent = 'Esperando os primeiros votos...';
      box.appendChild(empty);
    }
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
      renderBars('barras', state.barras);
    } else if (state.fase === 'resultado') {
      show('resultado');
      text('contador2', counter);
      text('categoria', state.categoria);
      renderFaces(state.vencedoresIds);
      if (state.vencedores.length) {
        text('vencedor', joinNames(state.vencedores));
        document.getElementById('vencedor').classList.toggle('multi', state.vencedores.length > 1);
        text('placar', (state.vencedores.length > 1 ? 'Empate com ' : '') + state.votosVencedor + (state.votosVencedor === 1 ? ' voto' : ' votos'));
      } else {
        text('vencedor', 'Ninguém votou');
        text('placar', '');
      }
      renderBars('barras2', state.barras.slice(0, 5));
      if (celebrated !== state.n && state.vencedores.length) {
        celebrated = state.n;
        confetti();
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
