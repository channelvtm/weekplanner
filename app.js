// ── Firebase Config ──
const firebaseConfig = {
  apiKey: "AIzaSyCFiorRvtiZH9Xrp0myBnhXlcLv7IXQekY",
  authDomain: "weekplanner-8c56b.firebaseapp.com",
  projectId: "weekplanner-8c56b",
  storageBucket: "weekplanner-8c56b.firebasestorage.app",
  messagingSenderId: "19567389985",
  appId: "1:19567389985:web:dae30383345e8103bc2260"
};

firebase.initializeApp(firebaseConfig);
const auth = firebase.auth();
const db = firebase.firestore();

// ── Constants ──
const COLORS = ['#91918e','#64948f','#548bb5','#9065b0','#c4554d','#d9730d','#cb912f','#448361'];
const DAY_NAMES = ['Lun','Mar','Mie','Jue','Vie','Sab','Dom'];
const MONTH_NAMES = ['Enero','Febrero','Marzo','Abril','Mayo','Junio','Julio','Agosto','Septiembre','Octubre','Noviembre','Diciembre'];

function parseColor(c) {
  if (!c) return [145, 145, 142];
  if (c.startsWith('#')) return [parseInt(c.slice(1,3),16), parseInt(c.slice(3,5),16), parseInt(c.slice(5,7),16)];
  const m = c.match(/(\d+)/g);
  return m ? m.map(Number) : [145, 145, 142];
}

// ── State ──
let currentWeekStart = getMonday(new Date());
let tasks = {};
let editingTask = null;
let editingDate = null;
let draggedTask = null;
let draggedFrom = null;
let currentUser = null;
let isOffline = false;
let saveTimeout = null;

// ── Date helpers ──
function getMonday(d) {
  const date = new Date(d);
  const day = date.getDay();
  const diff = date.getDate() - day + (day === 0 ? -6 : 1);
  date.setDate(diff);
  date.setHours(0, 0, 0, 0);
  return date;
}

function dateKey(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

// ── Data persistence ──
function save() {
  // Always save to localStorage as cache
  localStorage.setItem('wp_tasks', JSON.stringify(tasks));

  // If logged in, sync to Firestore (debounced)
  if (currentUser && !isOffline) {
    clearTimeout(saveTimeout);
    saveTimeout = setTimeout(() => saveToFirestore(), 500);
  }
}

async function saveToFirestore() {
  if (!currentUser) return;
  try {
    const ref = db.collection('users').doc(currentUser.uid);
    await ref.set({ tasks, updatedAt: firebase.firestore.FieldValue.serverTimestamp() }, { merge: true });
  } catch (e) {
    console.warn('Firestore save failed, using local cache:', e);
  }
}

async function loadFromFirestore() {
  if (!currentUser) return;
  try {
    const doc = await db.collection('users').doc(currentUser.uid).get();
    if (doc.exists && doc.data().tasks) {
      tasks = doc.data().tasks;
      localStorage.setItem('wp_tasks', JSON.stringify(tasks));
    } else {
      // First login — upload local tasks if any
      const local = JSON.parse(localStorage.getItem('wp_tasks') || '{}');
      if (Object.keys(local).length > 0) {
        tasks = local;
        saveToFirestore();
      }
    }
  } catch (e) {
    console.warn('Firestore load failed, using local cache:', e);
    tasks = JSON.parse(localStorage.getItem('wp_tasks') || '{}');
  }
}

function loadLocal() {
  tasks = JSON.parse(localStorage.getItem('wp_tasks') || '{}');
}

// ── Recurring tasks ──
function generateRecurring() {
  const allTasks = Object.values(tasks).flat();
  const end = new Date(currentWeekStart);
  end.setDate(end.getDate() + 7);

  allTasks.forEach(task => {
    if (!task.recur || task.recur === 'none') return;
    const origin = new Date(task.date);
    let next = new Date(origin);

    for (let i = 0; i < 200; i++) {
      switch (task.recur) {
        case 'daily': next.setDate(next.getDate() + 1); break;
        case 'weekly': next.setDate(next.getDate() + 7); break;
        case 'biweekly': next.setDate(next.getDate() + 14); break;
        case 'monthly': next.setMonth(next.getMonth() + 1); break;
      }
      if (next > end) break;
      const key = dateKey(next);
      if (!tasks[key]) tasks[key] = [];
      const exists = tasks[key].some(t => t.recurParent === task.id);
      if (!exists && next >= currentWeekStart && next < end) {
        tasks[key].push({
          id: crypto.randomUUID(),
          name: task.name,
          color: task.color,
          completed: false,
          subtasks: task.subtasks.map(s => ({ ...s, done: false, id: crypto.randomUUID() })),
          recur: 'none',
          recurParent: task.id,
          date: key
        });
      }
    }
  });
  save();
}

// ── Render ──
function render() {
  const grid = document.getElementById('weekGrid');
  grid.innerHTML = '';
  const today = dateKey(new Date());

  for (let i = 0; i < 8; i++) {
    const col = document.createElement('div');
    col.className = 'day-column';

    const header = document.createElement('div');
    header.className = 'day-header';

    let key;
    if (i < 7) {
      const d = new Date(currentWeekStart);
      d.setDate(d.getDate() + i);
      key = dateKey(d);
      if (key === today) col.classList.add('is-today');
      header.innerHTML = `<span>${DAY_NAMES[i]}</span><span class="day-num">${d.getDate()}</span>`;
    } else {
      key = 'someday';
      header.innerHTML = `<span class="day-num">Algun dia</span>`;
    }

    col.appendChild(header);
    col.dataset.date = key;

    const taskContainer = document.createElement('div');
    taskContainer.className = 'day-tasks';
    taskContainer.dataset.date = key;

    const dayTasks = tasks[key] || [];
    dayTasks.forEach(task => {
      taskContainer.appendChild(createTaskCard(task, key));
    });

    col.appendChild(taskContainer);

    const addBtn = document.createElement('button');
    addBtn.className = 'add-task-btn';
    addBtn.textContent = '+ Tarea';
    addBtn.addEventListener('click', () => openModal(null, key));
    col.appendChild(addBtn);

    setupDropZone(col, key);
    grid.appendChild(col);
  }

  updateWeekLabel();
}

function createTaskCard(task, dateKey) {
  const card = document.createElement('div');
  card.className = 'task-card' + (task.completed ? ' completed' : '');
  const c = task.color || COLORS[0];
  const rgb = parseColor(c);
  const opacity = document.documentElement.dataset.theme === 'dark' ? 0.22 : 0.18;
  card.style.backgroundColor = `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${opacity})`;
  card.style.setProperty('--task-color', c);
  card.draggable = true;
  card.dataset.id = task.id;

  card.addEventListener('dragstart', e => {
    draggedTask = task;
    draggedFrom = dateKey;
    card.classList.add('dragging');
    e.dataTransfer.effectAllowed = 'move';
  });

  card.addEventListener('dragend', () => {
    card.classList.remove('dragging');
    document.querySelectorAll('.drag-over').forEach(el => el.classList.remove('drag-over'));
  });

  let touchTimeout;
  card.addEventListener('touchstart', e => {
    touchTimeout = setTimeout(() => {
      draggedTask = task;
      draggedFrom = dateKey;
      card.classList.add('dragging');
    }, 300);
  }, { passive: true });

  card.addEventListener('touchend', (e) => {
    clearTimeout(touchTimeout);
    card.classList.remove('dragging');
    if (draggedTask) {
      const touch = e.changedTouches[0];
      const el = document.elementFromPoint(touch.clientX, touch.clientY);
      const col = el?.closest('.day-column');
      if (col && col.dataset.date) {
        moveTask(draggedTask, draggedFrom, col.dataset.date);
      }
      draggedTask = null;
      draggedFrom = null;
    }
  });

  const top = document.createElement('div');
  top.className = 'task-card-top';

  const check = document.createElement('div');
  check.className = 'task-check';
  check.addEventListener('click', e => {
    e.stopPropagation();
    task.completed = !task.completed;
    save();
    render();
  });

  const name = document.createElement('div');
  name.className = 'task-name';
  name.textContent = task.name;

  top.appendChild(check);
  top.appendChild(name);
  card.appendChild(top);

  const meta = document.createElement('div');
  meta.className = 'task-meta';
  let hasMeta = false;

  if (task.subtasks && task.subtasks.length > 0) {
    const done = task.subtasks.filter(s => s.done).length;
    const badge = document.createElement('span');
    badge.className = 'badge';
    badge.textContent = `${done}/${task.subtasks.length}`;
    meta.appendChild(badge);
    hasMeta = true;
  }

  if (task.recur && task.recur !== 'none') {
    const badge = document.createElement('span');
    badge.className = 'badge recur-badge';
    const labels = { daily: '↻ Diario', weekly: '↻ Semanal', biweekly: '↻ Quincenal', monthly: '↻ Mensual' };
    badge.textContent = labels[task.recur] || '';
    meta.appendChild(badge);
    hasMeta = true;
  }

  if (hasMeta) card.appendChild(meta);

  card.addEventListener('click', () => openModal(task, dateKey));

  return card;
}

function setupDropZone(col, key) {
  col.addEventListener('dragover', e => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    col.classList.add('drag-over');
  });
  col.addEventListener('dragleave', () => col.classList.remove('drag-over'));
  col.addEventListener('drop', e => {
    e.preventDefault();
    col.classList.remove('drag-over');
    if (draggedTask && draggedFrom) {
      moveTask(draggedTask, draggedFrom, key);
      draggedTask = null;
      draggedFrom = null;
    }
  });
}

function moveTask(task, fromKey, toKey) {
  if (fromKey === toKey) return;
  if (!tasks[fromKey]) return;
  tasks[fromKey] = tasks[fromKey].filter(t => t.id !== task.id);
  if (!tasks[toKey]) tasks[toKey] = [];
  task.date = toKey;
  tasks[toKey].push(task);
  save();
  render();
}

// ── Modal ──
function openModal(task, date) {
  editingTask = task;
  editingDate = date;

  document.getElementById('modalTitle').textContent = task ? 'Editar tarea' : 'Nueva tarea';
  document.getElementById('taskInput').value = task ? task.name : '';
  document.getElementById('recurSelect').value = task?.recur || 'none';
  document.getElementById('deleteTask').style.display = task ? '' : 'none';

  const colorPicker = document.getElementById('colorPicker');
  colorPicker.innerHTML = '';
  const selectedColor = task?.color || COLORS[0];
  COLORS.forEach(c => {
    const dot = document.createElement('div');
    dot.className = 'color-dot' + (c === selectedColor ? ' selected' : '');
    dot.style.background = c;
    dot.addEventListener('click', () => {
      colorPicker.querySelectorAll('.color-dot').forEach(d => d.classList.remove('selected'));
      dot.classList.add('selected');
    });
    colorPicker.appendChild(dot);
  });

  renderSubtasks(task?.subtasks || []);
  document.getElementById('taskModal').classList.remove('hidden');
  setTimeout(() => document.getElementById('taskInput').focus(), 100);
}

function renderSubtasks(subtasks) {
  const list = document.getElementById('subtaskList');
  list.innerHTML = '';
  subtasks.forEach((s, i) => {
    const item = document.createElement('div');
    item.className = 'subtask-item';

    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = s.done;
    cb.addEventListener('change', () => { s.done = cb.checked; });

    const span = document.createElement('span');
    span.textContent = s.name;
    if (s.done) span.classList.add('done');

    const rm = document.createElement('button');
    rm.className = 'remove-subtask';
    rm.textContent = '×';
    rm.addEventListener('click', () => {
      subtasks.splice(i, 1);
      renderSubtasks(subtasks);
    });

    item.appendChild(cb);
    item.appendChild(span);
    item.appendChild(rm);
    list.appendChild(item);
  });
  list._subtasks = subtasks;
}

function closeModal() {
  document.getElementById('taskModal').classList.add('hidden');
  editingTask = null;
  editingDate = null;
}

function saveCurrentTask() {
  const name = document.getElementById('taskInput').value.trim();
  if (!name) return;

  const color = document.querySelector('.color-dot.selected')?.style.background || COLORS[0];
  const recur = document.getElementById('recurSelect').value;
  const subtaskList = document.getElementById('subtaskList');
  const subtasks = (subtaskList._subtasks || []).map(s => ({
    id: s.id || crypto.randomUUID(),
    name: s.name,
    done: s.done
  }));

  if (editingTask) {
    editingTask.name = name;
    editingTask.color = color;
    editingTask.recur = recur;
    editingTask.subtasks = subtasks;
  } else {
    const newTask = {
      id: crypto.randomUUID(),
      name, color, completed: false, subtasks, recur,
      date: editingDate
    };
    if (!tasks[editingDate]) tasks[editingDate] = [];
    tasks[editingDate].push(newTask);
  }

  save();
  closeModal();
  render();
}

function deleteCurrentTask() {
  if (!editingTask || !editingDate) return;
  tasks[editingDate] = (tasks[editingDate] || []).filter(t => t.id !== editingTask.id);
  save();
  closeModal();
  render();
}

function updateWeekLabel() {
  const end = new Date(currentWeekStart);
  end.setDate(end.getDate() + 6);
  const label = document.getElementById('weekLabel');
  if (currentWeekStart.getMonth() === end.getMonth()) {
    label.textContent = `${currentWeekStart.getDate()} - ${end.getDate()} ${MONTH_NAMES[end.getMonth()]} ${end.getFullYear()}`;
  } else {
    label.textContent = `${currentWeekStart.getDate()} ${MONTH_NAMES[currentWeekStart.getMonth()]} - ${end.getDate()} ${MONTH_NAMES[end.getMonth()]} ${end.getFullYear()}`;
  }
}

function navigateWeek(offset) {
  currentWeekStart.setDate(currentWeekStart.getDate() + (offset * 7));
  generateRecurring();
  render();
}

// ── Auth UI ──
function showLogin() {
  document.getElementById('loginScreen').classList.remove('hidden');
  document.getElementById('app').classList.add('hidden');
}

function showApp() {
  document.getElementById('loginScreen').classList.add('hidden');
  document.getElementById('app').classList.remove('hidden');

  const userBtn = document.getElementById('userBtn');
  if (currentUser) {
    if (currentUser.photoURL) {
      userBtn.style.backgroundImage = `url(${currentUser.photoURL})`;
      userBtn.style.backgroundSize = 'cover';
      userBtn.textContent = '';
    } else {
      userBtn.textContent = currentUser.displayName?.[0] || '?';
    }
    document.getElementById('userName').textContent = currentUser.displayName || 'Usuario';
    document.getElementById('userEmail').textContent = currentUser.email || '';
    const avatar = document.getElementById('userAvatar');
    if (currentUser.photoURL) {
      avatar.src = currentUser.photoURL;
      avatar.style.display = '';
    } else {
      avatar.style.display = 'none';
    }
  } else {
    userBtn.textContent = '?';
    userBtn.style.backgroundImage = '';
  }

  generateRecurring();
  render();
}

function toggleUserMenu() {
  const menu = document.getElementById('userMenu');
  menu.classList.toggle('hidden');
}

// ── Auth ──
async function loginWithGoogle() {
  try {
    const provider = new firebase.auth.GoogleAuthProvider();
    await auth.signInWithPopup(provider);
  } catch (e) {
    console.error('Login failed:', e);
    if (e.code === 'auth/popup-blocked') {
      // Fallback to redirect
      const provider = new firebase.auth.GoogleAuthProvider();
      auth.signInWithRedirect(provider);
    }
  }
}

function useOffline() {
  isOffline = true;
  currentUser = null;
  loadLocal();
  showApp();
}

async function logout() {
  await auth.signOut();
  currentUser = null;
  isOffline = false;
  tasks = {};
  document.getElementById('userMenu').classList.add('hidden');
  showLogin();
}

// ── Auth state listener ──
auth.onAuthStateChanged(async (user) => {
  if (user) {
    currentUser = user;
    isOffline = false;
    await loadFromFirestore();
    showApp();
  } else if (!isOffline) {
    showLogin();
  }
});

// ── Events ──
document.getElementById('googleLogin').addEventListener('click', loginWithGoogle);
document.getElementById('offlineBtn').addEventListener('click', useOffline);
document.getElementById('prevWeek').addEventListener('click', () => navigateWeek(-1));
document.getElementById('nextWeek').addEventListener('click', () => navigateWeek(1));
document.getElementById('todayBtn').addEventListener('click', () => {
  currentWeekStart = getMonday(new Date());
  generateRecurring();
  render();
});
document.getElementById('modalClose').addEventListener('click', closeModal);
document.getElementById('saveTask').addEventListener('click', saveCurrentTask);
document.getElementById('deleteTask').addEventListener('click', deleteCurrentTask);
document.querySelector('.modal-backdrop')?.addEventListener('click', closeModal);
document.getElementById('userBtn').addEventListener('click', toggleUserMenu);
document.getElementById('logoutBtn').addEventListener('click', logout);

// Close user menu when clicking outside
document.addEventListener('click', e => {
  const menu = document.getElementById('userMenu');
  const btn = document.getElementById('userBtn');
  if (!menu.classList.contains('hidden') && !menu.contains(e.target) && !btn.contains(e.target)) {
    menu.classList.add('hidden');
  }
});

document.getElementById('addSubtaskBtn').addEventListener('click', () => {
  const input = document.getElementById('subtaskInput');
  const name = input.value.trim();
  if (!name) return;
  const list = document.getElementById('subtaskList');
  const subtasks = list._subtasks || [];
  subtasks.push({ id: crypto.randomUUID(), name, done: false });
  renderSubtasks(subtasks);
  input.value = '';
  input.focus();
});

document.getElementById('subtaskInput').addEventListener('keydown', e => {
  if (e.key === 'Enter') document.getElementById('addSubtaskBtn').click();
});

document.getElementById('taskInput').addEventListener('keydown', e => {
  if (e.key === 'Enter') saveCurrentTask();
});

document.addEventListener('keydown', e => {
  if (e.key === 'Escape') closeModal();
});

// ── Theme toggle ──
function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  document.getElementById('themeToggle').textContent = theme === 'dark' ? '☀️' : '🌙';
  localStorage.setItem('wp_theme', theme);
}

document.getElementById('themeToggle').addEventListener('click', () => {
  const current = document.documentElement.dataset.theme || 'light';
  applyTheme(current === 'dark' ? 'light' : 'dark');
  render();
});

applyTheme(localStorage.getItem('wp_theme') || 'light');

// ── PWA ──
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
