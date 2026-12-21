(function () {
  const oldBind = bind;
  const todayKey = () => dayKey(new Date());
  const repeatLabel = { none: '', daily: '毎日', weekly: '毎週', monthly: '毎月' };
  let taskSort = 'created';
  let taskDraft = { title: '', priority: 'medium', due: '', repeat: 'none' };
  let taskNotice = '';

  function rememberTaskDraft() {
    taskDraft = {
      title: document.querySelector('#taskInput').value,
      priority: document.querySelector('#taskPriority').value,
      due: document.querySelector('#taskDue').value,
      repeat: document.querySelector('#taskRepeat').value
    };
  }

  data.tasks = data.tasks.map(task => ({
    ...task,
    repeat: task.repeat || 'none',
    subtasks: Array.isArray(task.subtasks) ? task.subtasks : [],
    reminderAt: task.reminderAt || '',
    notified: Boolean(task.notified),
    completedOn: task.completedOn || ''
  }));
  save();

  let taskIdSequence = 0;
  const issuedTaskIds = new Set();

  function newTaskId() {
    const occupied = new Set(data.tasks.flatMap(task => [String(task.id), ...task.subtasks.map(subtask => String(subtask.id))]));
    let id = globalThis.crypto?.randomUUID?.();
    if (!id || occupied.has(String(id)) || issuedTaskIds.has(String(id))) {
      do { id = `task-${Date.now().toString(36)}-${(++taskIdSequence).toString(36)}-${Math.random().toString(36).slice(2)}`; }
      while (occupied.has(id) || issuedTaskIds.has(id));
    }
    issuedTaskIds.add(String(id));
    return id;
  }

  function repeatAnchorDay(task) {
    let current = task, anchor = null;
    const visited = new Set();
    while (current && !visited.has(String(current.id))) {
      visited.add(String(current.id));
      if (Number.isInteger(current.repeatAnchorDay) && current.repeatAnchorDay >= 1 && current.repeatAnchorDay <= 31) return current.repeatAnchorDay;
      const due = parseCalendarDate(current.due);
      if (due) anchor = due.getDate();
      current = current.repeatParent === undefined ? null : data.tasks.find(item => String(item.id) === String(current.repeatParent) && item !== current && item.repeat === 'monthly');
    }
    return anchor || (parseCalendarDate(task.completedOn) || new Date()).getDate();
  }

  function nextDate(task, referenceKey = todayKey()) {
    const reference = parseCalendarDate(referenceKey) || parseCalendarDate(todayKey());
    const base = parseCalendarDate(task.due) || new Date(reference.getTime());
    if (task.repeat === 'daily') {
      base.setTime(reference.getTime());
      base.setDate(base.getDate() + 1);
    } else if (task.repeat === 'weekly') {
      const elapsedDays = Math.floor((Date.parse(dayKey(reference) + 'T00:00:00Z') - Date.parse(dayKey(base) + 'T00:00:00Z')) / 86400000);
      base.setDate(base.getDate() + Math.max(1, Math.floor(elapsedDays / 7) + 1) * 7);
    } else if (task.repeat === 'monthly') {
      const anchor = repeatAnchorDay(task);
      const elapsedMonths = (reference.getFullYear() - base.getFullYear()) * 12 + reference.getMonth() - base.getMonth();
      base.setDate(1);
      base.setMonth(base.getMonth() + Math.max(1, elapsedMonths));
      const setAnchor = () => {
        const end = new Date(base.getTime());
        end.setMonth(end.getMonth() + 1, 0);
        base.setDate(Math.min(anchor, end.getDate()));
      };
      setAnchor();
      if (base <= reference) {
        base.setDate(1);
        base.setMonth(base.getMonth() + 1);
        setAnchor();
      }
    } else return '';
    return base.getFullYear() >= 1 && base.getFullYear() <= 9999 ? dayKey(base) : '';
  }

  function retireRepeatAncestors() {
    const parents = new Set(data.tasks.filter(task => task.repeatParent !== undefined && String(task.repeatParent) !== String(task.id)).map(task => String(task.repeatParent)));
    let changed = false;
    data.tasks.forEach(task => {
      if (!parents.has(String(task.id)) || task.repeatRetired) return;
      // 旧版で作られた次回タスクの祖先は、履歴のまま保持する。
      task.repeatRetired = true;
      task.nextOccurrenceOn = '';
      changed = true;
    });
    return changed;
  }

  // 「元に戻す」（app.js）が使えるときだけ、操作前のデータの写しを取って取り消せるようにする。
  const undoSnapshot = () => typeof snapshotData === 'function' ? snapshotData() : null;
  const announceUndo = (message, snapshot) => { if (snapshot !== null && typeof offerUndo === 'function') offerUndo(message, snapshot); };

  function setTaskCompleted(task, done) {
    if (!task || task.done === Boolean(done)) return;
    retireRepeatAncestors();
    const previousCompletedOn = task.completedOn;
    task.done = Boolean(done);
    task.completedOn = task.done ? todayKey() : '';
    // 完了の履歴を残す。繰り返しタスクは翌日に未完了へ戻るため、こなした回数はこの記録で数える。
    // チェックを外したときは、その完了の記録も消す（付け外しで回数が増えないように）。
    if (!Array.isArray(data.completions)) data.completions = [];
    if (task.done) data.completions.push({ taskId: task.id, title: task.title, date: task.completedOn });
    else {
      const index = data.completions.map(entry => String(entry.taskId) === String(task.id) && entry.date === previousCompletedOn).lastIndexOf(true);
      if (index >= 0) data.completions.splice(index, 1);
    }
    if (task.repeat === 'monthly') task.repeatAnchorDay = repeatAnchorDay(task);
    task.nextOccurrenceOn = task.done && !task.repeatRetired ? nextDate(task) : '';
  }

  // 集中画面などほかのファイルからも、繰り返しの次回予約を含めて同じ方法で完了にできるよう公開する。
  globalThis.dayflowTasks = { setCompleted: setTaskCompleted };

  // 旧呼び出しからもタスクが増えないよう、同じ行の次回だけを予約する。
  function spawnRepeat(task) {
    if (!task || !task.done) return;
    retireRepeatAncestors();
    if (task.repeat === 'monthly') task.repeatAnchorDay = repeatAnchorDay(task);
    task.nextOccurrenceOn = !task.repeatRetired ? nextDate(task, task.completedOn || todayKey()) : '';
  }

  function resetDailyTasks() {
    const key = todayKey();
    let changed = retireRepeatAncestors();
    data.tasks.forEach(task => {
      if (!['daily', 'weekly', 'monthly'].includes(task.repeat) || !task.done || task.repeatRetired) return;
      if (task.repeat === 'monthly' && !task.repeatAnchorDay) {
        task.repeatAnchorDay = repeatAnchorDay(task);
        changed = true;
      }
      if (!parseCalendarDate(task.nextOccurrenceOn)) {
        const completedOn = parseCalendarDate(task.completedOn) ? task.completedOn : parseCalendarDate(task.due) ? task.due : key;
        task.completedOn = completedOn;
        task.nextOccurrenceOn = nextDate(task, completedOn);
        changed = true;
      }
      if (!task.nextOccurrenceOn || task.nextOccurrenceOn > key) return;

      const scheduled = task.nextOccurrenceOn;
      const previousDue = task.due || task.completedOn || scheduled;
      const nextDue = task.repeat === 'daily' ? (task.due && task.due > key ? task.due : key) : scheduled;
      if (task.reminderAt) {
        const reminder = new Date(task.reminderAt);
        const offset = Math.round((Date.parse(nextDue + 'T00:00:00Z') - Date.parse(previousDue + 'T00:00:00Z')) / 86400000);
        if (Number.isFinite(reminder.getTime()) && Number.isFinite(offset)) {
          reminder.setDate(reminder.getDate() + offset);
          task.reminderAt = `${dayKey(reminder)}T${task.reminderAt.slice(11)}`;
        }
      }
      task.done = false;
      task.completedOn = '';
      task.nextOccurrenceOn = '';
      task.notified = false;
      task.subtasks = task.subtasks.map(subtask => ({ ...subtask, done: false }));
      if (task.due || task.repeat !== 'daily') task.due = nextDue;
      changed = true;
    });
    if (changed) save();
    return changed;
  }

  tasks = function () {
    const total = data.tasks.length;
    const done = data.tasks.filter(task => task.done).length;
    const overdue = data.tasks.filter(task => !task.done && task.due && task.due < todayKey()).length;
    return `<main class="page tasks-page">
      <div class="page-head">
        <h1 class="title">タスク</h1>
      </div>
      <section class="stats task-stats">
        <div class="stat"><b>${total}</b><span>合計</span></div>
        <div class="stat"><b>${total - done}</b><span>未完了</span></div>
        <div class="stat"><b>${done}</b><span>完了</span></div>
        <div class="stat"><b class="${overdue ? 'red' : ''}">${overdue}</b><span>期限切れ</span></div>
      </section>
      <p class="task-notice" role="status" ${taskNotice ? '' : 'hidden'}>${esc(taskNotice)}</p>
      <form class="toolbar" id="taskForm">
        <input class="input" id="taskInput" required maxlength="120" placeholder="新しいタスク" aria-label="タスク名" value="${esc(taskDraft.title)}">
        <select class="select" id="taskPriority" aria-label="優先度">${[['high','高'],['medium','中'],['low','低']].map(([value,label]) => `<option value="${value}" ${taskDraft.priority === value ? 'selected' : ''}>優先度 ${label}</option>`).join('')}</select>
        <input class="select" id="taskDue" type="date" min="0001-01-01" max="9999-12-31" aria-label="期限日" value="${esc(taskDraft.due)}">
        <select class="select" id="taskRepeat" aria-label="繰り返し">${[['none','繰り返しなし'],['daily','毎日'],['weekly','毎週'],['monthly','毎月']].map(([value,label]) => `<option value="${value}" ${taskDraft.repeat === value ? 'selected' : ''}>${label}</option>`).join('')}</select>
        <button class="button" type="submit">追加</button>
      </form>
      <p class="tool-hint">繰り返すタスクは、次回日に同じタスクが未完了へ戻ります。</p>
      <div class="toolbar task-search">
        <input class="input" id="search" value="${esc(query)}" placeholder="タスク・メモを検索" aria-label="タスクを検索">
        <select class="select" id="sort" aria-label="並び順">${[['created','追加順'],['due','期限順'],['priority','優先度順'],['name','名前順']].map(([value,label]) => `<option value="${value}" ${taskSort === value ? 'selected' : ''}>${label}</option>`).join('')}</select>
        <button type="button" class="ghost" id="resetTaskFilters">検索・絞り込みを解除</button>
      </div>
      <div class="filters">
        ${[['all','すべて'],['open','未完了'],['done','完了'],['overdue','期限切れ'],['repeat','繰り返し']].map(item => `<button class="filter ${filter === item[0] ? 'active' : ''}" data-filter="${item[0]}">${item[1]}</button>`).join('')}
      </div>
      <section class="panel task-panel" id="taskList"></section>
      <!-- たまにしか使わない操作は一覧の下にまとめ、何が起きるかを一文で添える -->
      <section class="panel task-extras" aria-labelledby="taskExtrasTitle">
        <h3 id="taskExtrasTitle">通知とバックアップ</h3>
        <div class="toolbar compact">
          <button class="button dim" id="enableNotifications">通知を許可</button>
          <button class="button dim" id="exportData">バックアップを保存</button>
          <label class="button dim file-button">バックアップから復元<input id="importData" type="file" accept="application/json"></label>
        </div>
        <p class="tool-hint">通知を許可すると、タスクの「通知日時」にお知らせします。バックアップはこの端末のデータ（タスク・予定・メモ・ブックマークなど）をファイルに保存し、「復元」で読み込むと今のデータと置き換わります。</p>
        <p class="tool-hint backup-last">${esc(lastBackupText())}</p>
      </section>
      <section class="panel task-extras" aria-labelledby="taskWidgetTitle">
        <h3 id="taskWidgetTitle">iPhoneのウィジェット</h3>
        <div class="toolbar compact">
          <button class="button dim" id="sendWidget">ウィジェットに送る</button>
        </div>
        <p class="tool-hint">未完了タスクを重要度の高い順に12件（タイトル・期限・優先度）と、TOOLS のブックマークで★を付けたもの5件（タイトル・URL）を、この端末の Scriptable アプリに渡してホーム画面のウィジェットに表示します（上段にタスク、下段にブックマーク）。ネットには送りません。タスクやブックマークを変えたら、もう一度押してください。初めて使うときの準備は README の「iPhoneのウィジェット」を見てください。</p>
      </section>
    </main>`;
  };

  getTasks = function () {
    const rank = { high: 0, medium: 1, low: 2 };
    const sort = document.querySelector('#sort')?.value || 'created';
    return data.tasks.filter(task => {
      const matches = filter === 'all' ||
        filter === 'open' && !task.done ||
        filter === 'done' && task.done ||
        filter === 'overdue' && !task.done && task.due && task.due < todayKey() ||
        filter === 'repeat' && task.repeat !== 'none';
      return matches && (task.title + ' ' + (task.note || '') + ' ' + task.subtasks.map(sub => sub.title).join(' ')).toLowerCase().includes(query.trim().toLowerCase());
    }).sort((a, b) => sort === 'name' ? a.title.localeCompare(b.title, 'ja') :
      sort === 'priority' ? rank[a.priority] - rank[b.priority] :
      sort === 'due' ? (a.due || '9999-99-99').localeCompare(b.due || '9999-99-99') :
      new Date(b.created) - new Date(a.created));
  };

  // 期限の日付を短く書く。今年なら「12/11」、別の年なら「2027/1/5」のように年を付けて誤解を防ぐ。
  const dueDateText = key => {
    const [year, month, day] = key.split('-').map(Number);
    return year === Number(todayKey().slice(0, 4)) ? `${month}/${day}` : `${year}/${month}/${day}`;
  };
  // 期限の表示はホーム画面と同じ書き方（期限切れ／今日まで／期限 M/D）にそろえる。
  const dueLabel = task => {
    if (!task.due) return '';
    const today = todayKey();
    if (!task.done && task.due < today) return `<span class="red">期限切れ ${esc(dueDateText(task.due))}</span>`;
    if (!task.done && task.due === today) return '<span class="due-today">今日まで</span>';
    return `<span>期限 ${esc(dueDateText(task.due))}</span>`;
  };
  // 0件のときは「まだ1件も無い」のか「絞り込みで0件になった」のかで、次にやることが違うので文を分ける。
  const emptyTasksMessage = () => data.tasks.length
    ? '<div class="empty">条件に一致するタスクはありません<small>「検索・絞り込みを解除」ですべてのタスクを表示できます</small></div>'
    : '<div class="empty">まだタスクがありません<small>上の「新しいタスク」欄に入力して「追加」を押してください</small></div>';

  drawTasks = function () {
    const list = document.querySelector('#taskList');
    const tasks = getTasks();
    list.innerHTML = tasks.length ? tasks.map(task => {
      const subDone = task.subtasks.filter(sub => sub.done).length;
      const meta = [
        `<span class="tag">優先度 ${task.priority === 'high' ? '高' : task.priority === 'medium' ? '中' : '低'}</span>`,
        dueLabel(task),
        task.repeat !== 'none' ? `<span>↻ ${repeatLabel[task.repeat]}</span>` : '',
        task.subtasks.length ? `<span>☑ ${subDone}/${task.subtasks.length}</span>` : '',
        task.reminderAt ? '<span>通知あり</span>' : '',
        task.note ? '<span>メモあり</span>' : '',
        task.done && task.nextOccurrenceOn ? `<span>次回 ${esc(task.nextOccurrenceOn)}</span>` : ''
      ].filter(Boolean).join('');
      return `<article class="task ${task.done ? 'done' : ''}">
        <input class="check" type="checkbox" data-toggle="${esc(task.id)}" ${task.done ? 'checked' : ''} aria-label="${esc(task.title)}を${task.done ? '未完了に戻す' : '完了にする'}">
        <div><div class="task-title">${esc(task.title)}</div><div class="meta">${meta}</div></div>
        <div class="task-actions">${task.done ? '' : `<button type="button" data-focus-task="${esc(task.id)}" aria-label="${esc(task.title)}に集中する">集中</button>`}<button type="button" data-edit="${esc(task.id)}" aria-label="${esc(task.title)}を編集">編集</button></div>
      </article>`;
    }).join('') : emptyTasksMessage();
    // 「解除」は検索や絞り込みを使っているときだけ出す（使っていないときは押しても何も起きないため）。
    const reset = document.querySelector('#resetTaskFilters');
    if (reset) reset.hidden = !(query.trim() || filter !== 'all');

    document.querySelectorAll('[data-toggle]').forEach(input => input.onchange = () => {
      const task = data.tasks.find(item => String(item.id) === input.dataset.toggle);
      if (!task) return;
      const snapshot = undoSnapshot();
      setTaskCompleted(task, input.checked);
      taskNotice = '';
      save();
      render();
      if (input.checked) announceUndo(`「${task.title}」を完了にしました。`, snapshot);
    });
    document.querySelectorAll('[data-edit]').forEach(button => button.onclick = () => editTask(button.dataset.edit));
    document.querySelectorAll('[data-focus-task]').forEach(button => button.onclick = () => startFocusTask(button.dataset.focusTask));
  };

  editTask = function (id) {
    const task = data.tasks.find(item => String(item.id) === String(id));
    if (!task) return;
    // サブタスクも下書きに含め、保存するまで元のタスクを変更しない。
    const draft = { ...task, subtasks: task.subtasks.map(sub => ({ ...sub })) };
    const initial = { due: task.due, reminderAt: task.reminderAt };
    let subtasksChanged = false;
    let newSubtask = '';
    const readDraft = () => {
      draft.title = document.querySelector('#editTitle').value;
      draft.priority = document.querySelector('#editPriority').value;
      draft.due = document.querySelector('#editDue').value;
      draft.repeat = document.querySelector('#editRepeat').value;
      draft.reminderAt = document.querySelector('#editReminder').value;
      draft.note = document.querySelector('#editNote').value;
      newSubtask = document.querySelector('#newSubtask').value;
    };
    const drawEditor = () => {
      const subtasks = draft.subtasks.map(sub => `<div class="subtask-row">
        <input type="checkbox" data-sub-toggle="${esc(sub.id)}" ${sub.done ? 'checked' : ''} aria-label="${esc(sub.title)}を完了にする">
        <span class="${sub.done ? 'struck' : ''}">${esc(sub.title)}</span>
        <button type="button" class="ghost" data-sub-remove="${esc(sub.id)}" aria-label="${esc(sub.title)}を削除">×</button>
      </div>`).join('') || '<div class="subtask-empty">サブタスクはありません</div>';
      modal(`<h2>タスクを編集</h2><form id="taskEditForm">
        <label for="editTitle">タスク名</label><input class="input" id="editTitle" required maxlength="120" value="${esc(draft.title)}">
        <div class="modal-grid">
          <div><label for="editPriority">優先度</label><select class="select" id="editPriority"><option value="high">高</option><option value="medium">中</option><option value="low">低</option></select></div>
          <div><label for="editDue">期限</label><input class="input" id="editDue" type="date" min="0001-01-01" max="9999-12-31" value="${esc(draft.due || '')}"></div>
          <div><label for="editRepeat">繰り返し</label><select class="select" id="editRepeat"><option value="none">なし</option><option value="daily">毎日</option><option value="weekly">毎週</option><option value="monthly">毎月</option></select></div>
          <div><label for="editReminder">通知日時</label><input class="input" id="editReminder" type="datetime-local" min="0001-01-01T00:00" max="9999-12-31T23:59" value="${esc(draft.reminderAt || '')}"></div>
        </div>
        <label for="editNote">メモ</label><textarea id="editNote" rows="3">${esc(draft.note || '')}</textarea>
        <label>サブタスク</label><div class="subtasks">${subtasks}</div>
        <div class="toolbar bottomless"><input class="input" id="newSubtask" maxlength="120" aria-label="新しいサブタスク" placeholder="サブタスク" value="${esc(newSubtask)}"><button type="button" class="button dim" id="addSubtask">追加</button></div>
        <div class="modal-actions"><button type="button" class="button dim" id="cancelEdit">キャンセル</button><button type="submit" class="button" id="saveEdit">保存</button></div>
      </form><div class="danger-zone"><p>次の確認画面で削除を確定します。</p><button type="button" class="button danger" id="askDelete">削除へ進む</button></div>`);
      document.querySelector('#editPriority').value = draft.priority;
      document.querySelector('#editRepeat').value = draft.repeat;
      document.querySelector('#cancelEdit').onclick = closeModal;
      const form = document.querySelector('#taskEditForm');
      const titleInput = document.querySelector('#editTitle');
      const dueInput = document.querySelector('#editDue');
      const reminderInput = document.querySelector('#editReminder');
      [titleInput, dueInput, reminderInput].forEach(input => input.oninput = () => input.setCustomValidity(''));
      form.onsubmit = event => {
        event.preventDefault();
        readDraft();
        titleInput.setCustomValidity(draft.title.trim() ? '' : 'タスク名を入力してください。');
        dueInput.setCustomValidity(!draft.due || isDateKey(draft.due) ? '' : '正しい期限日を入力してください。');
        const reminderValid = !draft.reminderAt || (/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d$/.test(draft.reminderAt) && isDateKey(draft.reminderAt.slice(0, 10)));
        reminderInput.setCustomValidity(reminderValid ? '' : '正しい通知日時を入力してください。');
        if (!form.reportValidity()) return;
        // 編集中に次回分へ切り替わっても、完了状態や未編集の日時を巻き戻さない。
        const updates = {
          title: draft.title.trim(), priority: draft.priority, repeat: draft.repeat, note: draft.note,
          due: draft.due === initial.due ? task.due : draft.due,
          reminderAt: draft.reminderAt === initial.reminderAt ? task.reminderAt : draft.reminderAt,
          subtasks: subtasksChanged ? draft.subtasks : task.subtasks
        };
        const scheduleChanged = updates.due !== task.due || updates.repeat !== task.repeat;
        if (updates.reminderAt !== task.reminderAt) updates.notified = false;
        if (scheduleChanged) {
          updates.repeatAnchorDay = updates.repeat === 'monthly' ? new Date((updates.due || todayKey()) + 'T12:00:00').getDate() : undefined;
          updates.repeatRetired = false;
          updates.nextOccurrenceOn = task.done && updates.repeat !== 'none' ? nextDate({ ...task, ...updates }) : '';
        }
        Object.assign(task, updates);
        taskNotice = '変更を保存しました。';
        save(); closeModal(); render();
      };
      const addSubtask = () => {
        readDraft();
        if (!newSubtask.trim()) return;
        draft.subtasks.push({ id: newTaskId(), title: newSubtask.trim(), done: false });
        subtasksChanged = true;
        newSubtask = '';
        drawEditor();
        document.querySelector('#newSubtask').focus();
      };
      document.querySelector('#addSubtask').onclick = addSubtask;
      document.querySelector('#newSubtask').onkeydown = event => {
        if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); addSubtask(); }
      };
      document.querySelectorAll('[data-sub-toggle]').forEach(input => input.onchange = () => {
        readDraft();
        const sub = draft.subtasks.find(item => String(item.id) === input.dataset.subToggle);
        if (sub) { sub.done = input.checked; subtasksChanged = true; }
        drawEditor();
      });
      document.querySelectorAll('[data-sub-remove]').forEach(button => button.onclick = () => {
        readDraft();
        draft.subtasks = draft.subtasks.filter(sub => String(sub.id) !== button.dataset.subRemove);
        subtasksChanged = true;
        drawEditor();
      });
      document.querySelector('#askDelete').onclick = () => confirmDelete('このタスクを完全に削除しますか？', () => {
        const snapshot = undoSnapshot();
        data.tasks = data.tasks.filter(item => String(item.id) !== String(task.id));
        taskNotice = 'タスクを削除しました。';
        save(); closeModal(); render();
        announceUndo(`「${task.title}」を削除しました。`, snapshot);
      });
    };
    drawEditor();
  };

  let selectedDay = todayKey();
  // 作成フォームの「繰り返し」などの初期値。予定を追加した後はここへ戻す。
  const emptyEventOptions = () => ({ repeat: 'none', repeatUntil: '', reminder: '', color: '', location: '', note: '' });
  let eventDraft = { date: selectedDay, endDate: selectedDay, time: '', endTime: '', title: '', ...emptyEventOptions() };
  let eventDraftStart = selectedDay;
  let eventOptionsOpen = false;
  // 予定の追加フォームは、ふだんは畳んでカレンダーを上に見せる。自分で開いたら、描き直しても開いたままにする。
  let eventFormOpen = false;
  let calendarNotice = '';

  function parseCalendarDate(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
    const date = new Date(value + 'T12:00:00');
    if (!Number.isFinite(date.getTime()) || date.getFullYear() < 1 || date.getFullYear() > 9999) return null;
    return calendarDateKey(date) === value ? date : null;
  }

  function calendarDateKey(date) {
    return `${String(date.getFullYear()).padStart(4, '0')}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  }

  // 同じ日の中では「前から続いている回 → 終日 → 時刻順 → タイトル順」に並べる。
  function compareOccurrences(a, b) {
    return a.occurrence.start.localeCompare(b.occurrence.start) || (a.event.time || '').localeCompare(b.event.time || '') || a.event.title.localeCompare(b.event.title, 'ja');
  }

  function rangeLabel(occurrence) {
    return occurrence.start === occurrence.end ? occurrence.start : `${occurrence.start} 〜 ${occurrence.end}`;
  }

  function shiftEventRange(start, end, nextStart) {
    const next = parseCalendarDate(nextStart);
    if (!next) return end;
    if (!end) return nextStart;
    if (!parseCalendarDate(start) || !parseCalendarDate(end) || end < start) return end;
    const span = Math.round((Date.parse(end + 'T00:00:00Z') - Date.parse(start + 'T00:00:00Z')) / 86400000);
    next.setDate(next.getDate() + span);
    return next.getFullYear() > 9999 ? '9999-12-31' : calendarDateKey(next);
  }

  function shiftEventDraftStart(key) {
    const previousStart = parseCalendarDate(eventDraft.date) ? eventDraft.date : eventDraftStart;
    eventDraft.endDate = shiftEventRange(previousStart, eventDraft.endDate, key);
    eventDraft.date = key;
    eventDraftStart = key;
  }

  function rememberEventDraft() {
    eventDraft = {
      date: document.querySelector('#eventDate').value,
      endDate: document.querySelector('#eventEndDate').value,
      time: document.querySelector('#eventTime').value,
      endTime: document.querySelector('#eventEndTime').value,
      title: document.querySelector('#eventTitle').value,
      repeat: document.querySelector('#eventRepeat').value || 'none',
      repeatUntil: document.querySelector('#eventRepeatUntil').value,
      reminder: document.querySelector('#eventReminder').value,
      color: document.querySelector('#eventColor').value,
      location: document.querySelector('#eventLocation').value,
      note: document.querySelector('#eventNote').value
    };
  }

  function selectCalendarDay(key, focusDay = false) {
    const date = parseCalendarDate(key);
    if (!date) return;
    selectedDay = key;
    shiftEventDraftStart(key);
    month = new Date(date.getTime());
    month.setDate(1);
    render();
    if (focusDay) document.querySelector(`[data-calendar-day="${key}"]`)?.focus();
  }

  function selectOptions(options, selected) {
    return options.map(([value, label]) => `<option value="${esc(value)}" ${String(selected) === value ? 'selected' : ''}>${esc(label)}</option>`).join('');
  }

  // 作成フォームと編集画面で共通の入力チェック。問題があれば欄にメッセージを付けて false を返す。
  function validateEventForm(form, fields) {
    const { title, date, endDate, time, endTime, repeat, repeatUntil } = fields;
    const repeatValue = repeat.value || 'none';
    title.setCustomValidity(title.value.trim() ? '' : '予定のタイトルを入力してください。');
    date.setCustomValidity(parseCalendarDate(date.value) ? '' : '正しい日付を入力してください。');
    time.setCustomValidity(!time.value || /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time.value) ? '' : '正しい時刻を入力してください。');
    endTime.setCustomValidity(endTime.value && !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(endTime.value) ? '正しい時刻を入力してください。' :
      parseCalendarDate(date.value) ? eventEndTimeError({ date: date.value, endDate: endDate.value || date.value, time: time.value, endTime: endTime.value }) : '');
    let endMessage = !endDate.value ? '' : !parseCalendarDate(endDate.value) ? '正しい終了日を入力してください。' : endDate.value < date.value ? '終了日は開始日以降にしてください。' : '';
    // 繰り返す予定は、次の回と重ならない長さに限る（例: 毎週なら7日以内）。
    if (!endMessage && parseCalendarDate(date.value)) endMessage = eventRepeatSpanError(repeatValue, scheduleDayDiff(date.value, endDate.value || date.value));
    endDate.setCustomValidity(endMessage);
    const untilUsed = repeatValue !== 'none' && repeatUntil.value;
    repeatUntil.setCustomValidity(!untilUsed ? '' : !parseCalendarDate(repeatUntil.value) ? '正しい繰り返しの終了日を入力してください。' : repeatUntil.value < date.value ? '繰り返しの終了日は開始日以降にしてください。' : '');
    return form.reportValidity();
  }

  // 入力欄の値から、保存する予定の項目を作る。
  function eventFieldsFrom(fields) {
    const date = fields.date.value, repeat = fields.repeat.value || 'none';
    return {
      title: fields.title.value.trim(), date, endDate: fields.endDate.value || date, time: fields.time.value,
      endTime: fields.time.value ? fields.endTime.value : '',
      repeat, repeatUntil: repeat === 'none' ? '' : fields.repeatUntil.value,
      reminder: fields.reminder.value === '' ? null : Number(fields.reminder.value),
      color: eventColorChoice(fields.color.value),
      location: fields.location.value.trim().slice(0, EVENT_LOCATION_MAX),
      note: fields.note.value.trim().slice(0, EVENT_NOTE_MAX)
    };
  }

  // 通知を選んだときに、まだ許可を求めていなければブラウザに許可を求める。
  // 予定の追加・保存ボタンを押した直後（利用者の操作の直後）に呼ぶ必要がある。
  function ensureNotificationPermission() {
    if (!('Notification' in window)) {
      calendarNotice = 'このブラウザは通知に対応していないため、予定の通知は届きません。';
      return;
    }
    if (Notification.permission === 'granted') return;
    if (Notification.permission === 'denied') {
      calendarNotice = '通知がブロックされています。ブラウザの設定でこのサイトの通知を許可してください。';
      return;
    }
    const request = Notification.requestPermission();
    if (request && typeof request.then === 'function') request.then(permission => {
      if (permission === 'granted') return;
      calendarNotice = '通知が許可されなかったため、予定の通知は届きません。';
      if (page === 'calendar') render();
    }).catch(() => {});
  }

  function editCalendarEvent(id, occurrenceStart = '') {
    const item = data.events.find(event => String(event.id) === String(id));
    if (!item) return;
    const repeating = eventRepeat(item) !== 'none';
    // 繰り返し予定をカレンダーの特定の日から開いた場合は、その回だけを消す選択肢も出す。
    const occurrence = repeating && parseCalendarDate(occurrenceStart) && eventStartsOn(item, occurrenceStart) ? occurrenceStart : '';
    const deleteZone = occurrence ?
      `<p>${esc(occurrence)} の回だけを消すか、すべての回を消すかを選べます。どちらも次の確認画面で確定します。</p>
        <div class="danger-actions"><button class="button danger" id="deleteEventOccurrence">この回だけ削除へ進む</button><button class="button danger" id="deleteCalendarEvent">すべての回を削除へ進む</button></div>` :
      `<p>次の確認画面で削除を確定します。</p><button class="button danger" id="deleteCalendarEvent">${repeating ? 'すべての回を削除へ進む' : '削除へ進む'}</button>`;
    modal(`<h2 id="eventEditHeading">予定を編集</h2>
      <form id="editEventForm">
        <label for="editEventTitle">タイトル</label><input class="input" id="editEventTitle" maxlength="120" required value="${esc(item.title)}">
        <div class="modal-grid">
          <div><label for="editEventDate">開始日</label><input class="input" id="editEventDate" type="date" min="0001-01-01" max="9999-12-31" required value="${esc(item.date)}"></div>
          <div><label for="editEventEndDate">終了日（空欄は同日）</label><input class="input" id="editEventEndDate" type="date" min="${esc(item.date)}" max="9999-12-31" value="${esc(eventEndKey(item))}"></div>
          <div><label for="editEventTime">開始時刻（空欄は終日）</label><input class="input" id="editEventTime" type="time" value="${esc(item.time || '')}"></div>
          <div><label for="editEventEndTime">終了時刻（空欄は未定）</label><input class="input" id="editEventEndTime" type="time" value="${esc(item.endTime || '')}"></div>
          <div><label for="editEventRepeat">繰り返し</label><select class="select" id="editEventRepeat">${selectOptions(EVENT_REPEAT_OPTIONS, eventRepeat(item))}</select></div>
          <div><label for="editEventRepeatUntil">繰り返しの終了日（空欄は無期限）</label><input class="input" id="editEventRepeatUntil" type="date" min="${esc(item.date)}" max="9999-12-31" value="${esc(item.repeatUntil || '')}" ${repeating ? '' : 'disabled'}></div>
          <div><label for="editEventReminder">通知</label><select class="select" id="editEventReminder">${selectOptions(EVENT_REMINDER_OPTIONS, eventReminderMinutes(item) ?? '')}</select></div>
          <div><label for="editEventColor">色</label><select class="select" id="editEventColor">${selectOptions(EVENT_COLOR_OPTIONS, eventColorChoice(item.color))}</select></div>
          <div class="modal-wide"><label for="editEventLocation">場所（URLも可）</label><input class="input" id="editEventLocation" maxlength="${EVENT_LOCATION_MAX}" value="${esc(item.location || '')}"></div>
        </div>
        <label for="editEventNote">メモ</label><textarea id="editEventNote" rows="3" maxlength="${EVENT_NOTE_MAX}">${esc(item.note || '')}</textarea>
        <p class="calendar-period-hint">終了日も予定に含みます。時刻は開始日のみに適用されます。${repeating ? '繰り返し予定の変更は、すべての回に反映されます。' : ''}通知はChronestを開いている間に届き、終日の予定は当日9:00を基準にします。</p>
        <div class="modal-actions"><button class="button dim" type="button" id="cancelEventEdit">キャンセル</button><button class="button" type="submit">保存</button></div>
      </form>
      <div class="danger-zone">${deleteZone}</div>`);
    const form = document.querySelector('#editEventForm');
    const fields = {
      title: document.querySelector('#editEventTitle'), date: document.querySelector('#editEventDate'),
      endDate: document.querySelector('#editEventEndDate'), time: document.querySelector('#editEventTime'), endTime: document.querySelector('#editEventEndTime'),
      repeat: document.querySelector('#editEventRepeat'), repeatUntil: document.querySelector('#editEventRepeatUntil'),
      reminder: document.querySelector('#editEventReminder'), color: document.querySelector('#editEventColor'),
      location: document.querySelector('#editEventLocation'), note: document.querySelector('#editEventNote')
    };
    let previousStart = item.date;
    [fields.title, fields.endDate, fields.time, fields.endTime, fields.repeatUntil].forEach(input => input.oninput = () => input.setCustomValidity(''));
    fields.repeat.onchange = () => {
      fields.endDate.setCustomValidity('');
      fields.repeatUntil.disabled = fields.repeat.value === 'none';
    };
    fields.date.oninput = () => {
      fields.date.setCustomValidity('');
      if (parseCalendarDate(fields.date.value)) {
        fields.endDate.value = shiftEventRange(previousStart, fields.endDate.value, fields.date.value);
        fields.endDate.min = fields.date.value;
        fields.repeatUntil.min = fields.date.value;
        fields.endDate.setCustomValidity('');
        previousStart = fields.date.value;
      }
    };
    document.querySelector('#cancelEventEdit').onclick = closeModal;
    form.onsubmit = event => {
      event.preventDefault();
      if (!validateEventForm(form, fields)) return;
      const next = eventFieldsFrom(fields);
      // 開始日や繰り返し方が変わると、「この回だけ削除」した日が別の回を指してしまうため解除する。
      const keepExceptions = next.repeat !== 'none' && next.date === item.date && next.repeat === eventRepeat(item);
      // 日時や通知のタイミングが変わったら、変更後の時刻でもう一度通知できるよう通知済みの記録を消す。
      // 旧データで項目が無い場合も「繰り返しなし・通知なし」とみなして比べる。
      const before = { date: item.date, time: item.time || '', repeat: eventRepeat(item), repeatUntil: item.repeatUntil || '', reminder: eventReminderMinutes(item) };
      const timingChanged = Object.keys(before).some(key => before[key] !== next[key]);
      Object.assign(item, next, { exceptions: keepExceptions ? (item.exceptions || []) : [] });
      if (timingChanged) item.remindedStart = '';
      calendarNotice = '';
      if (timingChanged && next.reminder !== null) ensureNotificationPermission();
      save();
      closeModal();
      // 繰り返し予定は、開いていた回の近くに表示を残す（開始日まで何か月も戻らないように）。
      const anchor = occurrence || item.date;
      const upcoming = occurrence ? eventOccurrencesBetween(item, anchor, scheduleAddDays(anchor, 400) || '9999-12-31')[0] : null;
      selectCalendarDay(upcoming ? (upcoming.start < anchor ? anchor : upcoming.start) : item.date);
    };
    document.querySelector('#deleteCalendarEvent').onclick = () => confirmDelete(repeating ? 'この予定のすべての回を完全に削除しますか？' : 'この予定を完全に削除しますか？', () => {
      const snapshot = undoSnapshot();
      data.events = data.events.filter(event => event !== item);
      save(); closeModal(); render();
      announceUndo(`予定「${item.title}」を削除しました。`, snapshot);
    });
    if (occurrence) document.querySelector('#deleteEventOccurrence').onclick = () => confirmDelete(`${occurrence} の回だけを削除しますか？ほかの回は残ります。`, () => {
      const snapshot = undoSnapshot();
      item.exceptions = [...new Set([...(item.exceptions || []), occurrence])].sort();
      save(); closeModal(); selectCalendarDay(occurrence);
      announceUndo(`${occurrence} の「${item.title}」を削除しました。`, snapshot);
    });
    fields.title.focus();
  }

  // タイムライン表示（pages.js）が、選択中の日付を使えるよう公開する。
  globalThis.dayflowCalendar = { selectedDay: () => selectedDay, select: key => selectCalendarDay(key) };

  calendar = function () {
    const year = month.getFullYear(), currentMonth = month.getMonth();
    const monthKey = `${String(year).padStart(4, '0')}-${String(currentMonth + 1).padStart(2, '0')}`;
    if (!selectedDay.startsWith(monthKey + '-')) {
      selectedDay = monthKey + '-01';
      shiftEventDraftStart(selectedDay);
    }
    const first = parseCalendarDate(monthKey + '-01');
    const end = new Date(first.getTime());
    end.setMonth(end.getMonth() + 1, 0);
    const start = first.getDay(), days = end.getDate();
    const firstKey = calendarDateKey(first), lastKey = calendarDateKey(end);
    // この月に1日でも重なる予定と、その月の中の各回。繰り返し予定は回ごとに展開する。
    const monthSeries = data.events.map(event => ({ event, occurrences: eventOccurrencesBetween(event, firstKey, lastKey) })).filter(item => item.occurrences.length);
    const occurrencesOn = key => monthSeries.flatMap(({ event, occurrences }) => occurrences.filter(occurrence => occurrence.start <= key && key <= occurrence.end).map(occurrence => ({ event, occurrence }))).sort(compareOccurrences);
    const dueTasks = data.tasks.filter(task => !task.done && (task.due || '').startsWith(monthKey + '-'));
    const selectedEvents = occurrencesOn(selectedDay);
    const selectedTasks = dueTasks.filter(task => task.due === selectedDay);
    const phaseLabel = { single: '', start: '開始', middle: '期間中', end: '終了' };
    // 1日だけの回は「10:00–11:30」、期間の初日は開始時刻、最終日は終了時刻（あれば）を出す。
    const timeLabel = ({ event, occurrence }, key) => {
      const phase = occurrencePhase(occurrence, key);
      if (phase === 'single') return eventTimeRange(event);
      if (phase === 'start') return event.time || '終日';
      return phase === 'end' && event.endTime ? `〜${event.endTime}` : phaseLabel[phase];
    };
    const details = ({ event, occurrence }, extra = '') => {
      const parts = [];
      if (occurrence.start !== occurrence.end) parts.push(`${rangeLabel(occurrence)} · ${event.time ? `開始 ${event.time}${event.endTime ? ` · 終了 ${event.endTime}` : ''}` : '終日'}`);
      if (eventRepeat(event) !== 'none') parts.push(`↻ ${eventRepeatLabel(event)}`);
      if (eventReminderMinutes(event) !== null) parts.push(`通知 ${eventReminderLabel(event)}`);
      if (extra) parts.push(extra);
      return parts.length ? `<small class="event-range-label">${parts.map(esc).join(' · ')}</small>` : '';
    };
    // 場所とメモ（URLは押せるリンクにする）。月の一覧では場所だけを出して短く保つ。
    const extras = (event, withNote = true) => (event.location ? `<small class="event-place">場所 ${eventTextHtml(event.location)}</small>` : '') +
      (withNote && event.note ? `<small class="event-note">${eventTextHtml(event.note)}</small>` : '');
    // 一覧のタイトルの前に、カレンダー上と同じ色の丸を付ける（色は補助。文字情報だけでも区別できる）。
    const titleWithSwatch = ({ event, occurrence }) => `<span class="agenda-event-title"><span class="event-swatch event-color-${eventColor(event, occurrence)}" aria-hidden="true"></span>${esc(event.title)}</span>`;
    const editButton = ({ event, occurrence }) => `<button class="ghost" data-event-edit="${esc(event.id)}" data-event-date="${esc(occurrence.start)}" aria-label="${esc(event.title)}を編集">編集</button>`;
    const cells = ['日','月','火','水','木','金','土'].map(day => `<div class="dayname">${day}</div>`);
    for (let index = 0; index < start; index++) cells.push('<div class="day day-outside" aria-hidden="true"></div>');
    for (let day = 1; day <= days; day++) {
      const key = `${monthKey}-${String(day).padStart(2, '0')}`;
      const dayEvents = occurrencesOn(key);
      const dayTasks = dueTasks.filter(task => task.due === key);
      const dayItems = dayEvents.map(({ event, occurrence }) => {
        const phase = occurrencePhase(occurrence, key), multiDay = phase !== 'single';
        const repeatText = eventRepeatLabel(event);
        const fullLabel = [rangeLabel(occurrence), event.time ? `開始 ${event.time}` : '終日', phaseLabel[phase], repeatText, event.title].filter(Boolean).join(' ') + (event.location ? `（${event.location}）` : '');
        const color = eventColor(event, occurrence);
        return {
          kind: multiDay ? 'range' : 'event', color, title: event.title,
          html: `<button type="button" class="event calendar-event colored-event event-color-${color} event-range-${phase} ${multiDay ? 'is-multi-day' : ''}" data-event-edit="${esc(event.id)}" data-event-date="${esc(occurrence.start)}" title="${esc(fullLabel)}" aria-label="${esc(fullLabel)}を編集">${multiDay ? `<span class="event-phase">${phaseLabel[phase]}</span>` : ''}<span class="calendar-event-title">${['single', 'start'].includes(phase) ? esc(event.time || '終日') + ' ' : ''}${repeatText ? '<span class="event-repeat-mark" aria-hidden="true">↻</span>' : ''}${esc(event.title)}</span></button>`
        };
      }).concat(dayTasks.map(task => ({
        kind: 'task', title: task.title,
        html: `<button type="button" class="event task-event calendar-event" data-calendar-task="${esc(task.id)}" title="期限 ${esc(task.title)}" aria-label="タスク ${esc(task.title)}を編集"><span class="calendar-event-title">期限 ${esc(task.title)}</span></button>`
      })));
      // 狭い画面では、予定名を1件1行の文字で並べる（入りきらない分は切り落として最初の数文字だけ見せる）。
      // 小さな文字は押しにくいので、押す操作はセル全体に広げた日付ボタンに任せ、ここは読み上げない飾りにする。
      cells.push(`<div class="day ${key === todayKey() ? 'today' : ''} ${key === selectedDay ? 'selected-day' : ''}">
        <button type="button" class="calendar-date" data-calendar-day="${key}" aria-label="${year}年${currentMonth + 1}月${day}日、予定${dayEvents.length}件、タスク期限${dayTasks.length}件" aria-pressed="${key === selectedDay}" ${key === todayKey() ? 'aria-current="date"' : ''}>${day}</button>
        <div class="calendar-day-markers" aria-hidden="true">${dayItems.slice(0, 3).map(item => `<span class="calendar-mark ${item.kind}-mark${item.color ? ` colored-mark event-color-${item.color}` : ''}">${esc(item.title)}</span>`).join('')}${dayItems.length > 3 ? `<span class="calendar-marker-count">+${dayItems.length - 3}</span>` : ''}</div>
        ${dayItems.slice(0, 3).map(item => item.html).join('')}
        ${dayItems.length > 3 ? `<button type="button" class="calendar-more" data-calendar-select="${key}" aria-label="${key}のすべての予定とタスク期限を表示">+${dayItems.length - 3}件</button>` : ''}
      </div>`);
    }
    for (let index = (start + days) % 7; index > 0 && index < 7; index++) cells.push('<div class="day day-outside" aria-hidden="true"></div>');
    // この月の予定一覧は、繰り返し予定も1件にまとめ、この月の最初の回の日付と回数を表示する。
    const monthRows = monthSeries.map(({ event, occurrences }) => ({
      event, occurrence: occurrences[0], count: occurrences.length,
      visibleDate: occurrences[0].start < firstKey ? firstKey : occurrences[0].start
    })).sort((a, b) => a.visibleDate.localeCompare(b.visibleDate) || compareOccurrences(a, b));
    // 折りたたんだ状態でも、選んでいる設定が分かるように見出しへ要約を出す。
    const optionLabel = (options, value) => options.find(([key]) => key === String(value))?.[1] || '';
    const optionSummary = [
      eventDraft.repeat !== 'none' ? optionLabel(EVENT_REPEAT_OPTIONS, eventDraft.repeat) : '',
      eventDraft.reminder !== '' ? `通知 ${optionLabel(EVENT_REMINDER_OPTIONS, eventDraft.reminder)}` : '',
      eventDraft.color ? `色 ${optionLabel(EVENT_COLOR_OPTIONS, eventDraft.color)}` : '',
      eventDraft.location.trim() ? `場所 ${eventDraft.location.trim().slice(0, 20)}` : '',
      eventDraft.note.trim() ? 'メモあり' : ''
    ].filter(Boolean).join('・');
    return `<main class="page calendar-page">
      <div class="page-head"><h1 class="title" aria-live="polite">${year}年 ${currentMonth + 1}月</h1><div class="calendar-navigation"><button class="ghost" id="prevMonth" aria-label="前の月" ${year === 1 && currentMonth === 0 ? 'disabled' : ''}>←</button><button class="ghost" id="todayMonth">今日</button><button class="ghost" id="nextMonth" aria-label="次の月" ${year === 9999 && currentMonth === 11 ? 'disabled' : ''}>→</button></div></div>
      <details class="calendar-add" id="eventAdd" ${eventFormOpen || eventDraft.title.trim() || optionSummary ? 'open' : ''}>
        <summary class="button calendar-add-toggle"><span class="when-closed">＋ 予定を追加</span><span class="when-open">− 入力欄を閉じる</span></summary>
      <form class="toolbar calendar-form" id="eventForm">
        <div class="field"><label for="eventDate">開始日</label><input class="select" id="eventDate" type="date" min="0001-01-01" max="9999-12-31" value="${esc(eventDraft.date)}" required></div>
        <div class="field"><label for="eventEndDate">終了日（空欄は同日）</label><input class="select" id="eventEndDate" type="date" min="${esc(eventDraft.date)}" max="9999-12-31" value="${esc(eventDraft.endDate)}"></div>
        <div class="field"><label for="eventTime">開始時刻（空欄は終日）</label><input class="select" id="eventTime" type="time" value="${esc(eventDraft.time)}"></div>
        <div class="field"><label for="eventEndTime">終了時刻（空欄は未定）</label><input class="select" id="eventEndTime" type="time" value="${esc(eventDraft.endTime)}"></div>
        <div class="field calendar-title-field"><label for="eventTitle">タイトル</label><input class="input" id="eventTitle" maxlength="120" required placeholder="新しい予定" value="${esc(eventDraft.title)}"></div>
        <button class="button" type="submit">予定を追加</button>
        <details class="calendar-options" id="eventOptions" ${eventOptionsOpen || optionSummary ? 'open' : ''}>
          <summary>場所・メモ・繰り返し・通知・色${optionSummary ? `<span class="calendar-options-summary">${esc(optionSummary)}</span>` : ''}</summary>
          <div class="calendar-options-grid">
            <div class="field calendar-options-wide"><label for="eventLocation">場所（URLも可）</label><input class="input" id="eventLocation" maxlength="${EVENT_LOCATION_MAX}" placeholder="例: 第2会議室 / https://…" value="${esc(eventDraft.location)}"></div>
            <div class="field calendar-options-wide"><label for="eventNote">メモ</label><textarea id="eventNote" rows="3" maxlength="${EVENT_NOTE_MAX}" placeholder="持ち物・連絡先など">${esc(eventDraft.note)}</textarea></div>
            <div class="field"><label for="eventRepeat">繰り返し</label><select class="select" id="eventRepeat">${selectOptions(EVENT_REPEAT_OPTIONS, eventDraft.repeat)}</select></div>
            <div class="field"><label for="eventRepeatUntil">繰り返しの終了日（空欄は無期限）</label><input class="select" id="eventRepeatUntil" type="date" min="${esc(eventDraft.date)}" max="9999-12-31" value="${esc(eventDraft.repeatUntil)}" ${eventDraft.repeat === 'none' ? 'disabled' : ''}></div>
            <div class="field"><label for="eventReminder">通知</label><select class="select" id="eventReminder">${selectOptions(EVENT_REMINDER_OPTIONS, eventDraft.reminder)}</select></div>
            <div class="field"><label for="eventColor">色</label><select class="select" id="eventColor">${selectOptions(EVENT_COLOR_OPTIONS, eventDraft.color)}</select></div>
          </div>
          <p class="calendar-options-hint">通知はChronestを開いている間に届きます。終日の予定は当日9:00を基準にします。</p>
        </details>
      </form>
      <p class="calendar-period-hint">開始日〜終了日をまとめて登録。日付を選ぶと下に予定を表示します。時刻は開始日のみに適用されます。</p>
      </details>
      <p class="task-notice calendar-notice" role="status" ${calendarNotice ? '' : 'hidden'}>${esc(calendarNotice)}</p>
      <section class="panel calendar-panel" aria-label="${year}年${currentMonth + 1}月のカレンダー"><div class="calendar">${cells.join('')}</div></section>
      <section class="panel calendar-agenda" aria-labelledby="selectedDayHeading"><h3 class="calendar-selection-heading" id="selectedDayHeading">${esc(selectedDay)} の予定 <span>${selectedEvents.length + selectedTasks.length}件</span></h3>
        ${selectedEvents.map(item => `<div class="agenda-row"><time>${esc(timeLabel(item, selectedDay))}</time><span class="agenda-event-copy">${titleWithSwatch(item)}${details(item)}${extras(item.event)}</span>${editButton(item)}</div>`).join('')}
        ${selectedTasks.map(task => `<div class="agenda-row"><time class="tag">期限</time><span>${esc(task.title)}</span><button class="ghost" data-calendar-task="${esc(task.id)}" aria-label="タスク ${esc(task.title)}を編集">タスクを編集</button></div>`).join('')}
        ${selectedEvents.length || selectedTasks.length ? '' : '<div class="empty">この日の予定・タスク期限はありません</div>'}
      </section>
      <section class="panel calendar-agenda" aria-labelledby="monthAgendaHeading"><h3 id="monthAgendaHeading">この月の予定 · ${monthRows.length}件</h3>
        ${monthRows.map(row => `<div class="agenda-row month-agenda-row"><button class="ghost agenda-date" data-calendar-select="${esc(row.visibleDate)}" aria-label="${esc(row.visibleDate)}の予定を表示、予定期間 ${esc(rangeLabel(row.occurrence))}">${esc(row.visibleDate.slice(5))}</button><time>${esc(timeLabel(row, row.visibleDate))}</time><span class="agenda-event-copy">${titleWithSwatch(row)}${details(row, eventRepeat(row.event) !== 'none' ? `この月${row.count}回` : '')}${extras(row.event, false)}</span>${editButton(row)}</div>`).join('') || '<div class="empty">この月の予定はありません</div>'}
      </section>
    </main>`;
  };

  // ---- バックアップの記録（最後に保存した日・「あとで」の期限）----
  // 端末ごとの小さな設定として保存する。保存できない環境でも、バックアップ自体は動くようにする。
  const BACKUP_RECORD_KEY = 'dayflow-backup-reminder';
  function readBackupRecord() {
    try { return JSON.parse(localStorage.getItem(BACKUP_RECORD_KEY) || 'null'); } catch (_) { return null; }
  }
  function writeBackupRecord(record) {
    try { localStorage.setItem(BACKUP_RECORD_KEY, JSON.stringify(record)); } catch (_) { /* 記録できなくても続ける */ }
  }
  const hasAnyData = () => data.tasks.length + data.events.length + data.notes.length + (data.bookmarks?.length || 0) > 0;
  // 判定の計算は insights.js にある。読み込み途中でまだ無いときは「知らせない」として扱う。
  function backupState() {
    if (typeof backupReminder !== 'function') return { due: false, last: '', days: null };
    const state = backupReminder(readBackupRecord(), todayKey(), hasAnyData());
    if (state.record) writeBackupRecord(state.record);
    return state;
  }
  function lastBackupText() {
    const record = readBackupRecord();
    const last = typeof record?.lastBackup === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(record.lastBackup) ? record.lastBackup : '';
    if (!last) return 'この端末では、まだバックアップを保存していません。';
    const days = typeof scheduleDayDiff === 'function' ? scheduleDayDiff(last, todayKey()) : null;
    return `前回のバックアップ: ${dueDateText(last)}${days === 0 ? '（今日）' : days > 0 ? `（${days}日前）` : ''}`;
  }

  function exportData() {
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const anchor = document.createElement('a');
    anchor.href = URL.createObjectURL(blob);
    anchor.download = `chronest-${todayKey()}.json`;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(anchor.href), 1000);
    // 保存した日を記録し、お知らせの「あとで」も解除する。
    writeBackupRecord({ lastBackup: todayKey(), snoozeUntil: '' });
    render();
  }
  // ホーム画面（pages.js）からお知らせの表示・保存・「あとで」を使えるようにする。
  globalThis.chronestBackup = {
    state: backupState,
    save: exportData,
    snooze() {
      if (typeof backupSnoozed === 'function') writeBackupRecord(backupSnoozed(readBackupRecord(), todayKey()));
      render();
    }
  };

  function importData(file) {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const incoming = JSON.parse(String(reader.result));
        const restored = normalizeData(incoming, { strict: true });
        restored.tasks.forEach(task => { task.notified = false; });
        modal(`<h2>バックアップを復元</h2><p>現在のデータを選択したバックアップで置き換えます。</p><div class="modal-actions"><button class="button dim" id="cancelImport">キャンセル</button><button class="button" id="confirmImport">復元する</button></div>`);
        document.querySelector('#cancelImport').onclick = closeModal;
        document.querySelector('#confirmImport').onclick = () => {
          data = restored;
          resetDailyTasks();
          save(); closeModal(); render();
        };
      } catch {
        alert('Chronestのバックアップファイルではありません。');
      }
    };
    reader.onerror = () => alert('バックアップファイルを読み込めませんでした。');
    reader.readAsText(file);
  }

  function enableNotifications() {
    if (!('Notification' in window)) return alert('このブラウザは通知に対応していません。');
    Notification.requestPermission().then(permission => alert(permission === 'granted' ? '通知を有効にしました。' : '通知は許可されませんでした。'));
  }

  function checkReminders() {
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    let changed = false;
    data.tasks.forEach(task => {
      if (!task.done && task.reminderAt && !task.notified && new Date(task.reminderAt).getTime() <= Date.now()) {
        showAppNotification(task.title, `task-${task.id}`);
        task.notified = true;
        changed = true;
      }
    });
    // 予定は回ごとに通知する。通知した回の開始日を remindedStart に記録し、同じ回を二度通知しない。
    const now = new Date();
    data.events.forEach(event => {
      const start = eventReminderDue(event, now);
      if (!start) return;
      const when = `${Number(start.slice(5, 7))}/${Number(start.slice(8, 10))} ${event.time || '終日'}`;
      showAppNotification(`${when} ${event.title}${event.location ? ` @ ${event.location}` : ''}`, `event-${event.id}-${start}`);
      event.remindedStart = start;
      changed = true;
    });
    if (changed) save();
  }

  bind = function () {
    if (page !== 'tasks' && page !== 'calendar') oldBind();
    if (page === 'tasks') {
      const form = document.querySelector('#taskForm');
      const taskInput = document.querySelector('#taskInput');
      const taskDue = document.querySelector('#taskDue');
      ['#taskInput', '#taskPriority', '#taskDue', '#taskRepeat'].forEach(selector => {
        const input = document.querySelector(selector);
        input.oninput = () => { input.setCustomValidity(''); rememberTaskDraft(); };
        input.onchange = () => { input.setCustomValidity(''); rememberTaskDraft(); };
      });
      form.onsubmit = event => {
        event.preventDefault();
        rememberTaskDraft();
        const title = taskDraft.title.trim();
        taskInput.setCustomValidity(title ? '' : 'タスク名を入力してください。');
        taskDue.setCustomValidity(!taskDraft.due || isDateKey(taskDraft.due) ? '' : '正しい期限日を入力してください。');
        if (!form.reportValidity()) return;
        data.tasks.unshift({
          id: newTaskId(), title, priority: taskDraft.priority,
          due: taskDraft.due, note: '', done: false,
          created: new Date().toISOString(), repeat: taskDraft.repeat,
          ...(taskDraft.repeat === 'monthly' ? { repeatAnchorDay: new Date((taskDraft.due || todayKey()) + 'T12:00:00').getDate() } : {}),
          subtasks: [], reminderAt: '', notified: false, completedOn: ''
        });
        // 登録したタスクが検索や完了フィルターで隠れないようにする。
        filter = 'all'; query = '';
        taskDraft = { ...taskDraft, title: '' };
        taskNotice = 'タスクを追加しました。';
        save(); render();
        document.querySelector('#taskInput').focus();
      };
      document.querySelector('#enableNotifications').onclick = enableNotifications;
      document.querySelector('#exportData').onclick = exportData;
      // widget.js が読み込めなかったときもボタンで止まらないよう、有無を確かめてから呼ぶ。
      document.querySelector('#sendWidget').onclick = () => globalThis.chronestWidget?.send();
      document.querySelector('#importData').onchange = event => {
        if (event.target.files[0]) importData(event.target.files[0]);
        event.target.value = '';
      };
      document.querySelector('#search').oninput = event => { query = event.target.value; drawTasks(); };
      document.querySelector('#sort').onchange = event => { taskSort = event.target.value; drawTasks(); };
      document.querySelector('#resetTaskFilters').onclick = () => { query = ''; filter = 'all'; render(); };
      document.querySelectorAll('[data-filter]').forEach(button => button.onclick = () => { filter = button.dataset.filter; render(); });
      drawTasks();
    }
    if (page === 'calendar') {
      const moveMonth = offset => {
        rememberEventDraft();
        // 先に1日に戻すと、31日からの移動でも翌月を飛び越さない。
        const next = new Date(month.getTime());
        next.setDate(1);
        next.setMonth(next.getMonth() + offset);
        if (next.getFullYear() < 1 || next.getFullYear() > 9999) return;
        selectCalendarDay(calendarDateKey(next));
        document.querySelector(offset < 0 ? '#prevMonth' : '#nextMonth').focus();
      };
      document.querySelector('#prevMonth').onclick = () => moveMonth(-1);
      document.querySelector('#nextMonth').onclick = () => moveMonth(1);
      document.querySelector('#todayMonth').onclick = () => {
        rememberEventDraft();
        selectCalendarDay(todayKey(), true);
      };
      document.querySelectorAll('[data-calendar-day], [data-calendar-select]').forEach(button => {
        button.onclick = () => {
          rememberEventDraft();
          selectCalendarDay(button.dataset.calendarDay || button.dataset.calendarSelect, true);
        };
      });
      document.querySelectorAll('[data-calendar-day]').forEach(button => {
        button.onkeydown = event => {
          const offsets = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
          if (!(event.key in offsets)) return;
          event.preventDefault();
          const next = parseCalendarDate(button.dataset.calendarDay);
          next.setDate(next.getDate() + offsets[event.key]);
          rememberEventDraft();
          selectCalendarDay(calendarDateKey(next), true);
        };
      });
      document.querySelectorAll('[data-event-edit]').forEach(button => button.onclick = () => {
        rememberEventDraft();
        editCalendarEvent(button.dataset.eventEdit, button.dataset.eventDate);
      });
      document.querySelectorAll('[data-calendar-task]').forEach(button => button.onclick = () => {
        rememberEventDraft();
        editTask(button.dataset.calendarTask);
      });
      const form = document.querySelector('#eventForm');
      const fields = {
        title: document.querySelector('#eventTitle'), date: document.querySelector('#eventDate'),
        endDate: document.querySelector('#eventEndDate'), time: document.querySelector('#eventTime'), endTime: document.querySelector('#eventEndTime'),
        repeat: document.querySelector('#eventRepeat'), repeatUntil: document.querySelector('#eventRepeatUntil'),
        reminder: document.querySelector('#eventReminder'), color: document.querySelector('#eventColor'),
        location: document.querySelector('#eventLocation'), note: document.querySelector('#eventNote')
      };
      [fields.title, fields.endDate, fields.time, fields.endTime, fields.repeatUntil].forEach(input => input.oninput = () => {
        input.setCustomValidity('');
        rememberEventDraft();
      });
      fields.reminder.onchange = () => rememberEventDraft();
      fields.color.onchange = () => rememberEventDraft();
      [fields.location, fields.note].forEach(input => input.oninput = () => rememberEventDraft());
      fields.repeat.onchange = () => {
        fields.endDate.setCustomValidity('');
        fields.repeatUntil.disabled = fields.repeat.value === 'none';
        rememberEventDraft();
      };
      const options = document.querySelector('#eventOptions');
      options.ontoggle = () => { eventOptionsOpen = Boolean(options.open); };
      const addPanel = document.querySelector('#eventAdd');
      // 開いたら、いちばん使うタイトル欄にすぐ入力できるようにする。
      // ただし利用者が見出しを押したときだけ（描き直しで最初から開いているときに、入力位置を勝手に動かさない）。
      let openedByUser = false;
      const addToggle = document.querySelector('#eventAdd > summary');
      if (addToggle) addToggle.onclick = () => { openedByUser = true; };
      if (addPanel) addPanel.ontoggle = () => {
        eventFormOpen = Boolean(addPanel.open);
        if (eventFormOpen && openedByUser) fields.title.focus();
        openedByUser = false;
      };
      fields.date.oninput = () => {
        fields.date.setCustomValidity('');
        if (parseCalendarDate(fields.date.value)) {
          shiftEventDraftStart(fields.date.value);
          fields.endDate.value = eventDraft.endDate;
          fields.endDate.min = fields.date.value;
          fields.repeatUntil.min = fields.date.value;
          fields.endDate.setCustomValidity('');
        }
        rememberEventDraft();
      };
      fields.date.onchange = () => {
        rememberEventDraft();
        if (parseCalendarDate(fields.date.value)) selectCalendarDay(fields.date.value);
      };
      form.onsubmit = event => {
        event.preventDefault();
        if (!validateEventForm(form, fields)) return;
        const next = eventFieldsFrom(fields);
        data.events.push({
          id: globalThis.crypto?.randomUUID?.() || `event-${Date.now()}-${Math.random().toString(36).slice(2)}`,
          ...next, exceptions: [], remindedStart: ''
        });
        eventDraft = { date: next.date, endDate: next.date, time: '', endTime: '', title: '', ...emptyEventOptions() };
        calendarNotice = '';
        if (next.reminder !== null) ensureNotificationPermission();
        save();
        selectCalendarDay(next.date);
        document.querySelector('#eventTitle').focus();
      };
    }
  };

  resetDailyTasks();
  render();
  checkReminders();
  setInterval(() => {
    if (resetDailyTasks()) render();
    checkReminders();
  }, 30000);
})();
