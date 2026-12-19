const menu = document.querySelector('.menu');
const navigation = document.querySelector('#navigation');

function toggleMenu(open) {
  menu.setAttribute('aria-expanded', String(open));
  menu.setAttribute('aria-label', open ? '关闭导航' : '展开导航');
  navigation.classList.toggle('visible', open);
  menu.querySelector('path').setAttribute('d', open ? 'M5 5l14 14M19 5 5 19' : 'M3 8h18M3 16h18');
}

menu.addEventListener('click', () => toggleMenu(!navigation.classList.contains('visible')));
document.addEventListener('click', event => {
  if (!menu.contains(event.target) && navigation.classList.contains('visible')) toggleMenu(false);
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && navigation.classList.contains('visible')) {
    toggleMenu(false);
    menu.focus();
  }
});

const guide = document.querySelector('#guide');
const viewer = document.querySelector('#viewer');
for (const dialog of [guide, viewer]) {
  dialog.querySelector('.close').addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', event => {
    if (event.target !== dialog) return;
    const box = dialog.getBoundingClientRect();
    if (event.clientX < box.left || event.clientX > box.right ||
        event.clientY < box.top || event.clientY > box.bottom) dialog.close();
  });
}
for (const button of document.querySelectorAll('[data-guide]')) {
  button.addEventListener('click', () => {
    guide.showModal();
    guide.scrollTop = 0;
  });
}

const descriptions = {
  dubbing: '为一条视频配旁白，粘贴整段台词，试听并选定音色后提交。要做一组短视频，用「批量配音」每行写一条，生成的音频会分别存入「作品」。',
  design: '试着写下「声音清亮，说话稍慢，像在给朋友讲故事」。再输入一句试听台词，听听效果。喜欢这个声音，就把它保存到音色库。',
  clone: '录一段自己或已获授权的人声，选择 1 至 12 秒清晰的片段。转录并校对录音原话，再写下想让这个声音说的新台词。',
  edit: '从作品中选一段旁白，或者导入一段录音。选用预设或写下语气要求，调整语速，再提交任务。新版本会另存，方便和原声对比。'
};
const features = [...document.querySelectorAll('.features button')];
const [previous, next] = viewer.querySelectorAll('.browse button');
let currentFeature = 0;

function showFeature(index) {
  currentFeature = (index + features.length) % features.length;
  const button = features[currentFeature];
  const id = button.dataset.detail;
  const title = button.querySelector('.name').textContent;
  const image = viewer.querySelector('img');
  image.alt = '即声' + title + '界面';
  image.src = 'assets/screens/' + id + '.png';
  viewer.querySelector('h2').textContent = title;
  viewer.querySelector('p').textContent = descriptions[id];
  viewer.querySelector('.browse span').textContent = (currentFeature + 1) + ' / ' + features.length;
  viewer.scrollTop = 0;
}

for (const opener of document.querySelectorAll('[data-detail]')) {
  opener.addEventListener('click', () => {
    showFeature(features.findIndex(button => button.dataset.detail === opener.dataset.detail));
    viewer.showModal();
  });
}
previous.addEventListener('click', () => showFeature(currentFeature - 1));
next.addEventListener('click', () => showFeature(currentFeature + 1));
viewer.addEventListener('keydown', event => {
  if (event.key === 'ArrowLeft') showFeature(currentFeature - 1);
  if (event.key === 'ArrowRight') showFeature(currentFeature + 1);
});

// 每段试听按等长区间预采样，直接打开本地 HTML 也能显示波形。
const levels = {
  morning: [48, 42, 55, 59, 54, 69, 62, 54, 47, 70, 52, 18, 61, 72, 75, 54, 70, 63, 37, 81, 44, 48, 11, 8, 48, 61, 47, 28, 60, 20, 32, 73, 42, 52, 71, 51, 46, 55, 43, 65, 54, 40, 56, 30, 50, 14],
  ocean: [67, 49, 42, 49, 48, 43, 52, 32, 37, 19, 65, 54, 48, 70, 50, 45, 31, 9, 8, 67, 60, 66, 47, 47, 65, 36, 38, 55, 56, 63, 60, 47, 81, 42, 35, 35, 44, 57, 47, 44, 44, 43, 54, 63, 15, 8],
  travel: [50, 77, 71, 25, 77, 78, 23, 78, 80, 69, 18, 60, 63, 35, 10, 64, 75, 56, 42, 80, 72, 53, 81, 77, 81, 66, 24, 54, 58, 19, 77, 72, 29, 21, 68, 22, 28, 59, 71, 37, 33, 43, 25, 12, 8, 8]
};
const controls = document.querySelector('#controls');
let activeAudio;
function formatTime(seconds) {
  return '0:' + String(Math.round(seconds)).padStart(2, '0');
}

function setupSample(card) {
  const id = card.id;
  const title = card.querySelector('h3').textContent;
  card.append(controls.content.cloneNode(true));
  const player = new Audio();
  player.preload = 'metadata';
  const buttons = [...document.querySelectorAll('[data-track="' + id + '"]'), card.querySelector('.toggle')];
  const range = card.querySelector('input');
  const time = card.querySelector('time');
  const wave = card.querySelector('.wave');
  range.setAttribute('aria-label', title + '播放进度');
  for (const level of levels[id]) {
    const bar = document.createElement('i');
    bar.style.setProperty('--level', level + '%');
    wave.appendChild(bar);
  }

  function updatePosition() {
    if (!Number.isFinite(player.duration)) return;
    const position = player.ended ? 0 : player.currentTime;
    const fraction = position / player.duration;
    range.value = fraction * 100;
    range.setAttribute('aria-valuetext', formatTime(position) + ' / ' + formatTime(player.duration));
    time.textContent = formatTime(player.duration - position);
    for (const button of buttons) button.style.setProperty('--progress', fraction);
    for (let i = 0; i < wave.children.length; i++) {
      wave.children[i].classList.toggle('played', i < fraction * wave.children.length);
    }
  }

  function updateControls() {
    const playing = !player.paused && !player.ended;
    for (const button of buttons) {
      button.classList.toggle('playing', playing);
      button.setAttribute('aria-label', (playing ? '暂停试听' : '试听配音') + '，' + title);
      button.querySelector('use').setAttribute('href', playing ? '#pause' : '#play');
      const label = button.querySelector('span');
      if (label) label.textContent = playing ? '暂停试听' : '试听配音';
    }
    updatePosition();
  }

  async function togglePlayback(event) {
    const feedback = event.currentTarget.closest('.intro, article').querySelector('.feedback');
    feedback.textContent = '';
    if (!player.paused) {
      player.pause();
      return;
    }
    activeAudio?.pause();
    activeAudio = player;
    try {
      if (player.error) player.load();
      await player.play();
    } catch (error) {
      if (error.name !== 'AbortError') feedback.textContent = '试听加载失败，请重试。';
      updateControls();
    }
  }

  for (const button of buttons) button.addEventListener('click', togglePlayback);
  range.addEventListener('input', () => {
    if (Number.isFinite(player.duration)) player.currentTime = player.duration * range.value / 100;
    updatePosition();
  });
  player.addEventListener('loadedmetadata', updatePosition);
  player.addEventListener('timeupdate', updatePosition);
  player.addEventListener('play', updateControls);
  player.addEventListener('pause', updateControls);
  player.addEventListener('ended', updateControls);
  player.src = 'assets/audio/' + id + '.mp3';
  updateControls();
}

document.querySelectorAll('.samples article').forEach(setupSample);
