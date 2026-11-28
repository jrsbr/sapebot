export const TELAO_HTML = `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>SapeAwards ao vivo</title>
<style>
  :root {
    --bg1: #6a2fd1; --bg2: #46178f; --bg3: #220a4a;
    --c0: #e21b3c; --c1: #1368ce; --c2: #d89e00; --c3: #26890c; --c4: #0aa3a3; --c5: #c2187a;
  }
  * { box-sizing: border-box; }
  html, body { margin: 0; height: 100%; }
  body {
    background: radial-gradient(circle at 18% 8%, var(--bg1) 0%, var(--bg2) 42%, var(--bg3) 100%);
    color: #fff;
    font-family: "Montserrat", "Segoe UI", system-ui, -apple-system, sans-serif;
    overflow: hidden;
  }
  .screen { position: absolute; inset: 0; display: none; flex-direction: column; padding: 4vh 5vw; }
  .screen.on { display: flex; }
  .brand { font-weight: 900; letter-spacing: .04em; font-size: clamp(18px, 2.2vw, 34px); opacity: .85; }
  .brand b { color: #ffd23f; }
  .top { display: flex; align-items: center; justify-content: space-between; gap: 3vw; }
  .counter { font-weight: 800; font-size: clamp(16px, 2vw, 30px); opacity: .9; }
  .question {
    margin: 3vh 0 3vh; background: #fff; color: #1d1d1f; border-radius: 18px;
    padding: 2.6vh 3vw; text-align: center; font-weight: 900; line-height: 1.12;
    font-size: clamp(30px, 4.6vw, 80px); box-shadow: 0 14px 0 rgba(0,0,0,.18);
  }
  .row { display: flex; gap: 3vw; flex: 1; min-height: 0; }
  .timer {
    flex: 0 0 auto; width: clamp(120px, 15vh, 220px); height: clamp(120px, 15vh, 220px); border-radius: 50%;
    display: grid; place-items: center; font-weight: 900; font-size: clamp(44px, 7vh, 96px);
    background: conic-gradient(#ffd23f var(--p, 100%), rgba(255,255,255,.14) 0);
    position: relative;
  }
  .timer::after { content: ""; position: absolute; inset: 10px; border-radius: 50%; background: var(--bg2); }
  .timer span { position: relative; z-index: 1; }
  .timer.hurry span { color: #ff6b6b; animation: pulse .5s ease-in-out infinite alternate; }
  .side { display: flex; flex-direction: column; align-items: center; gap: 2vh; }
  .votes { text-align: center; font-weight: 800; font-size: clamp(18px, 2.4vh, 34px); }
  .votes strong { display: block; font-size: clamp(40px, 7vh, 96px); line-height: 1; }
  .bars { flex: 1; display: flex; flex-direction: column; gap: 1.2vh; justify-content: flex-start; min-width: 0; }
  .bar { position: relative; height: clamp(34px, 6.4vh, 76px); border-radius: 12px; background: rgba(255,255,255,.1); overflow: hidden; }
  .fill { position: absolute; inset: 0 auto 0 0; width: 0; border-radius: 12px; transition: width .7s cubic-bezier(.2,.9,.3,1.2); }
  .label { position: absolute; inset: 0; display: flex; align-items: center; justify-content: space-between; padding: 0 1.6vw; font-weight: 800; font-size: clamp(18px, 3vh, 40px); text-shadow: 0 2px 0 rgba(0,0,0,.25); }
  .empty { margin: auto; text-align: center; font-weight: 800; font-size: clamp(24px, 4vh, 54px); opacity: .8; }
  .hint { text-align: center; font-weight: 700; font-size: clamp(16px, 2.4vh, 32px); opacity: .85; margin-top: 2vh; }
  .center { margin: auto; text-align: center; }
  .big { font-weight: 900; font-size: clamp(56px, 10vw, 190px); line-height: 1; text-shadow: 0 10px 0 rgba(0,0,0,.2); }
  .sub { font-weight: 800; font-size: clamp(22px, 3.6vh, 52px); opacity: .9; margin-top: 2vh; }
  .winner { font-weight: 900; font-size: clamp(56px, 9vw, 170px); line-height: 1.05; color: #ffd23f; text-shadow: 0 10px 0 rgba(0,0,0,.25); animation: pop .8s cubic-bezier(.2,1.6,.4,1) both; }
  .tag { display: inline-block; background: #fff; color: #46178f; font-weight: 900; border-radius: 999px; padding: 1vh 2.4vw; font-size: clamp(18px, 3vh, 40px); margin-bottom: 3vh; }
  .podium { margin-top: 5vh; display: flex; flex-direction: column; gap: 1.4vh; align-items: center; font-weight: 800; font-size: clamp(22px, 3.8vh, 52px); }
  .confetti { position: fixed; top: -4vh; width: 1.1vw; height: 1.8vw; border-radius: 3px; opacity: .95; animation: fall linear forwards; pointer-events: none; }
  @keyframes fall { to { transform: translateY(110vh) rotate(720deg); } }
  @keyframes pop { from { transform: scale(.3); opacity: 0; } to { transform: scale(1); opacity: 1; } }
  @keyframes pulse { from { transform: scale(1); } to { transform: scale(1.12); } }
</style>
</head>
<body>
<section id="espera" class="screen on">
  <div class="top"><div class="brand"><b>Sape</b>Awards</div><div></div></div>
  <div class="center">
    <div class="big"><span style="color:#ffd23f">Sape</span>Awards</div>
    <div class="sub">Votação ao vivo</div>
    <div class="podium" id="podium"></div>
  </div>
  <div class="hint">Mande o nome de quem merece no WhatsApp do Sapebot</div>
</section>

<section id="aberta" class="screen">
  <div class="top"><div class="brand"><b>Sape</b>Awards ao vivo</div><div class="counter" id="contador"></div></div>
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
  <div class="top"><div class="brand"><b>Sape</b>Awards ao vivo</div><div class="counter" id="contador2"></div></div>
  <div class="center">
    <div class="tag" id="categoria"></div>
    <div class="winner" id="vencedor"></div>
    <div class="sub" id="placar"></div>
  </div>
  <div class="bars" id="barras2" style="flex:0 0 auto; max-height:34vh; overflow:hidden"></div>
</section>

<script>
(function () {
  var token = new URLSearchParams(location.search).get('t') || '';
  var colors = ['var(--c0)', 'var(--c1)', 'var(--c2)', 'var(--c3)', 'var(--c4)', 'var(--c5)'];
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
      }
      box.appendChild(row);
      row.children[0].style.background = colors[i % colors.length];
      row.children[0].style.width = Math.max(6, Math.round((b.votos / max) * 100)) + '%';
      row.children[1].children[1].textContent = String(b.votos);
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
    var palette = ['#e21b3c', '#1368ce', '#d89e00', '#26890c', '#ffd23f', '#ffffff', '#c2187a'];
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
      if (state.vencedores.length) {
        text('vencedor', joinNames(state.vencedores));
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

  load();
  setInterval(load, 1000);
  setInterval(tick, 200);
})();
</script>
</body>
</html>
`;
