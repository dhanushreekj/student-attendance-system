const API = '/api';

let summary = { required_percent: 85, date: null, students: [] };
let today = null;          // the server's "today", the latest date that can be marked
let detailsStudentId = null;

// ------------------------------------------------------------------ helpers

// Create an element: el('td', { className: 'x' }, child1, 'text', ...)
function el(tag, props = {}, ...children) {
    const node = document.createElement(tag);
    Object.assign(node, props);
    for (const child of children.flat()) {
        if (child === null || child === undefined || child === false) continue;
        node.append(child instanceof Node ? child : document.createTextNode(child));
    }
    return node;
}

async function api(path, options = {}) {
    const response = await fetch(`${API}${path}`, {
        headers: { 'Content-Type': 'application/json' },
        cache: 'no-store',
        ...options
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
        throw new Error(data.message || data.error || 'Request failed');
    }
    return data;
}

let toastTimer;
function toast(message, isError = false) {
    const box = document.getElementById('toast');
    const openDialog = document.querySelector('dialog[open]');
    (openDialog || document.body).append(box);
    box.textContent = message;
    box.className = isError ? 'show error' : 'show';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { box.className = ''; }, 2600);
}

function formatDate(iso) {
    const [y, m, d] = iso.split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString('en-IN', {
        day: 'numeric', month: 'short', year: 'numeric'
    });
}

function plural(n, word) {
    return `${n} ${word}${n === 1 ? '' : 'es'}`;
}

function selectedDate() {
    return document.getElementById('attendanceDate').value || today;
}

function barClass(percent, required) {
    if (percent >= required) return 'good';
    if (percent >= required - 10) return 'warn';
    return 'bad';
}

// One-line explanation of where a student stands against the required %
function targetText(s, required) {
    if (s.total === 0) return { text: 'No classes recorded yet', ok: true };
    if (s.classes_needed > 0) {
        return { text: `Needs ${plural(s.classes_needed, 'class')} in a row to reach ${required}%`, ok: false };
    }
    if (s.can_miss > 0) {
        return { text: `Can miss ${plural(s.can_miss, 'class')} and stay above ${required}%`, ok: true };
    }
    return { text: `Exactly at the limit: cannot miss the next class`, ok: true };
}

// --------------------------------------------------------------- main table

async function loadSummary() {
    try {
        const date = document.getElementById('attendanceDate').value;
        summary = await api(`/summary${date ? `?date=${date}` : ''}`);

        if (!today) {
            today = summary.date;
            const picker = document.getElementById('attendanceDate');
            picker.value = today;
            picker.max = today;
        }

        render();
    } catch (error) {
        console.error(error);
        toast('Unable to load student records.', true);
    }
}

function render() {
    const required = summary.required_percent;
    const date = summary.date;
    const label = date === today ? 'today' : `on ${formatDate(date)}`;

    document.querySelectorAll('#requiredPercent, .required').forEach(n => { n.textContent = required; });
    document.querySelectorAll('.stat-date').forEach(n => { n.textContent = label; });

    const students = summary.students;
    document.getElementById('statTotal').textContent = students.length;
    document.getElementById('statPresent').textContent = students.filter(s => s.status_on_date === 'Present').length;
    document.getElementById('statAbsent').textContent = students.filter(s => s.status_on_date === 'Absent').length;
    document.getElementById('statBelow').textContent =
        students.filter(s => s.total > 0 && s.percentage < required).length;

    const query = document.getElementById('search').value.trim().toLowerCase();
    const visible = students.filter(s =>
        s.student_id.toLowerCase().includes(query) || s.student_name.toLowerCase().includes(query));

    const tbody = document.getElementById('studentList');
    tbody.replaceChildren(...visible.map(s => studentRow(s, required)));
    document.getElementById('emptyMessage').hidden = visible.length > 0;
}

function studentRow(s, required) {
    const target = targetText(s, required);

    const percent = s.percentage ?? 0;
    const progress = el('div', { className: 'progress' },
        el('div', { className: 'bar' },
            el('span', { className: barClass(percent, required), style: `width:${s.total ? percent : 0}%` })),
        el('small', {}, s.total ? `${percent}%  ·  ${s.present}/${s.total} classes` : '—')
    );

    const status = s.status_on_date;
    const badge = el('span', {
        className: `badge ${status === 'Present' ? 'badge-present' : status === 'Absent' ? 'badge-absent' : 'badge-none'}`
    }, status || 'Not marked');

    const presentBtn = el('button', {
        className: `btn btn-present${status === 'Present' ? ' active' : ''}`,
        onclick: () => markAttendance(s.student_id, 'Present')
    }, 'Present');
    const absentBtn = el('button', {
        className: `btn btn-absent${status === 'Absent' ? ' active' : ''}`,
        onclick: () => markAttendance(s.student_id, 'Absent')
    }, 'Absent');

    return el('tr', {},
        el('td', { className: 'student-id' }, s.student_id),
        el('td', { className: 'name-cell' },
            s.student_name,
            el('span', { className: `hint ${target.ok ? 'hint-ok' : 'hint-warn'}` }, target.text)),
        el('td', {}, progress),
        el('td', {}, badge),
        el('td', {}, el('div', { className: 'mark' }, presentBtn, absentBtn)),
        el('td', {}, el('div', { className: 'actions' },
            el('button', { className: 'btn btn-light', onclick: () => openDetails(s.student_id) }, 'Details'),
            el('button', { className: 'btn btn-light', onclick: () => openEdit(s) }, 'Edit'),
            el('button', { className: 'btn btn-danger-text', onclick: () => deleteStudent(s) }, 'Delete')
        ))
    );
}

// ----------------------------------------------------------------- actions

async function markAttendance(student_id, status) {
    try {
        await api('/attendance', {
            method: 'POST',
            body: JSON.stringify({ student_id, status, date: selectedDate() })
        });
        toast(`${student_id} marked ${status} for ${formatDate(selectedDate())}`);
        await loadSummary();
        if (detailsStudentId === student_id) openDetails(student_id);
    } catch (error) {
        toast(error.message, true);
    }
}

document.getElementById('studentForm').addEventListener('submit', async function (event) {
    event.preventDefault();
    const student_id = document.getElementById('studentId').value.trim();
    const student_name = document.getElementById('studentName').value.trim();

    try {
        await api('/students', { method: 'POST', body: JSON.stringify({ student_id, student_name }) });
        toast('Student added successfully');
        this.reset();
        loadSummary();
    } catch (error) {
        toast(error.message, true);
    }
});

function openEdit(s) {
    document.getElementById('editId').value = s.student_id;
    document.getElementById('editName').value = s.student_name;
    document.getElementById('editDialog').showModal();
    document.getElementById('editName').select();
}

document.getElementById('editForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    const id = document.getElementById('editId').value;
    const student_name = document.getElementById('editName').value.trim();

    try {
        await api(`/students/${encodeURIComponent(id)}`, {
            method: 'PUT',
            body: JSON.stringify({ student_name })
        });
        document.getElementById('editDialog').close();
        toast('Student updated');
        loadSummary();
    } catch (error) {
        toast(error.message, true);
    }
});

async function deleteStudent(s) {
    const ok = confirm(`Delete ${s.student_name} (${s.student_id}) and all of their attendance records?\nThis cannot be undone.`);
    if (!ok) return;

    try {
        await api(`/students/${encodeURIComponent(s.student_id)}`, { method: 'DELETE' });
        toast('Student deleted');
        loadSummary();
    } catch (error) {
        toast(error.message, true);
    }
}

// ----------------------------------------------------------------- details

async function openDetails(student_id) {
    detailsStudentId = student_id;
    const dialog = document.getElementById('detailsDialog');
    const s = summary.students.find(x => x.student_id === student_id);
    if (!s) return;

    const required = summary.required_percent;
    document.getElementById('detailsTitle').textContent = `${s.student_name} (${s.student_id})`;

    let history = [];
    try {
        history = await api(`/students/${encodeURIComponent(student_id)}/attendance`);
    } catch (error) {
        toast(error.message, true);
    }

    let notice;
    if (s.total === 0) {
        notice = el('div', { className: 'notice notice-none' }, 'No attendance has been recorded for this student yet.');
    } else if (s.classes_needed > 0) {
        notice = el('div', { className: 'notice notice-warn' },
            `Attendance is ${s.percentage}%, below the required ${required}%. `,
            el('strong', {}, `${s.student_name} must attend the next ${plural(s.classes_needed, 'class')} without missing any`),
            ` to reach ${required}%.`);
    } else {
        notice = el('div', { className: 'notice notice-ok' },
            `Attendance is ${s.percentage}%, meeting the required ${required}%. `,
            s.can_miss > 0
                ? el('strong', {}, `Can miss up to ${plural(s.can_miss, 'class')} and still stay at or above ${required}%.`)
                : el('strong', {}, 'Cannot miss the next class without dropping below the limit.'));
    }

    const absentDates = s.absent_dates.length
        ? el('div', { className: 'chips' }, s.absent_dates.map(d => el('span', { className: 'chip' }, formatDate(d))))
        : el('p', { className: 'hint hint-ok' }, 'Never absent.');

    const historyTable = history.length
        ? el('div', { className: 'table-wrap' }, el('table', { className: 'history' },
            el('thead', {}, el('tr', {}, el('th', {}, 'Date'), el('th', {}, 'Status'), el('th', {}, 'Change'))),
            el('tbody', {}, history.map(r => el('tr', {},
                el('td', {}, formatDate(r.attendance_date)),
                el('td', {}, el('span', { className: `badge ${r.status === 'Present' ? 'badge-present' : 'badge-absent'}` }, r.status)),
                el('td', {}, el('div', { className: 'actions' },
                    el('button', {
                        className: 'btn btn-light btn-sm',
                        onclick: () => updateRecord(r.attendance_id, r.status === 'Present' ? 'Absent' : 'Present')
                    }, `Mark ${r.status === 'Present' ? 'Absent' : 'Present'}`),
                    el('button', {
                        className: 'btn btn-danger-text btn-sm',
                        onclick: () => deleteRecord(r)
                    }, 'Remove')
                ))
            )))
        ))
        : el('p', { className: 'hint' }, 'No records.');

    document.getElementById('detailsBody').replaceChildren(
        el('div', { className: 'detail-stats' },
            el('div', {}, el('strong', {}, s.total), el('span', {}, 'Classes')),
            el('div', {}, el('strong', {}, s.present), el('span', {}, 'Present')),
            el('div', {}, el('strong', {}, s.absent), el('span', {}, 'Absent')),
            el('div', {}, el('strong', {}, s.total ? `${s.percentage}%` : '—'), el('span', {}, 'Attendance'))
        ),
        notice,
        el('h3', {}, `Dates absent (${s.absent_dates.length})`),
        absentDates,
        el('h3', {}, 'Full history'),
        historyTable
    );

    if (!dialog.open) dialog.showModal();
}

async function updateRecord(id, status) {
    try {
        await api(`/attendance/${id}`, { method: 'PUT', body: JSON.stringify({ status }) });
        toast(`Changed to ${status}`);
        await loadSummary();
        openDetails(detailsStudentId);
    } catch (error) {
        toast(error.message, true);
    }
}

async function deleteRecord(r) {
    if (!confirm(`Remove the attendance record for ${formatDate(r.attendance_date)}?`)) return;
    try {
        await api(`/attendance/${r.attendance_id}`, { method: 'DELETE' });
        toast('Record removed');
        await loadSummary();
        openDetails(detailsStudentId);
    } catch (error) {
        toast(error.message, true);
    }
}

// ------------------------------------------------------------- dialogs etc.

document.querySelectorAll('[data-close]').forEach(button =>
    button.addEventListener('click', () => button.closest('dialog').close()));

document.getElementById('detailsDialog').addEventListener('close', () => { detailsStudentId = null; });

// Close a dialog by clicking the dark area around it
document.querySelectorAll('dialog').forEach(dialog =>
    dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); }));

document.getElementById('attendanceDate').addEventListener('change', loadSummary);
document.getElementById('search').addEventListener('input', render);

// Show which Kubernetes pods served this page
async function loadPodInfo() {
    const show = async (url, key, elementId) => {
        try {
            const response = await fetch(url, { cache: 'no-store' });
            const data = await response.json();
            document.getElementById(elementId).textContent = data[key];
        } catch {
            document.getElementById(elementId).textContent = 'unavailable';
        }
    };

    show('/frontend-info', 'frontend', 'frontendPod');
    show(`${API}/pod-info`, 'backend', 'backendPod');
}

// Load records when page opens
loadSummary();
loadPodInfo();
