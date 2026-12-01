const API = '/api';

// Load students and attendance
async function loadStudents() {
    try {
        const studentResponse = await fetch(`${API}/students`);
        const attendanceResponse = await fetch(`${API}/attendance`);

        if (!studentResponse.ok || !attendanceResponse.ok) {
            throw new Error('Unable to fetch records');
        }

        const students = await studentResponse.json();
        const attendance = await attendanceResponse.json();

        const today = new Date();
        const todayString =
            `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;

        const attendanceMap = {};

        attendance.forEach(record => {
            const date = String(record.attendance_date).slice(0, 10);

            if (date === todayString) {
                attendanceMap[record.student_id] = record.status;
            }
        });

        const table = document.getElementById('studentList');
        table.innerHTML = '';

        students.forEach(student => {
            const row = document.createElement('tr');

            const idCell = document.createElement('td');
            idCell.textContent = student.student_id;

            const nameCell = document.createElement('td');
            nameCell.textContent = student.student_name;

            const attendanceCell = document.createElement('td');

            const status = document.createElement('span');
            status.textContent =
                attendanceMap[student.student_id] || 'Not marked';

            const presentButton = document.createElement('button');
            presentButton.textContent = 'Present';
            presentButton.className = 'present';

            const absentButton = document.createElement('button');
            absentButton.textContent = 'Absent';
            absentButton.className = 'absent';

            presentButton.onclick = () =>
                markAttendance(student.student_id, 'Present', status);

            absentButton.onclick = () =>
                markAttendance(student.student_id, 'Absent', status);

            attendanceCell.append(
                status,
                document.createTextNode(' '),
                presentButton,
                document.createTextNode(' '),
                absentButton
            );

            row.append(idCell, nameCell, attendanceCell);
            table.appendChild(row);
        });

    } catch (error) {
        console.error(error);
        alert('Unable to load student records.');
    }
}

// Add student
document.getElementById('studentForm')
.addEventListener('submit', async function(event) {

    event.preventDefault();

    const student_id =
        document.getElementById('studentId').value.trim();

    const student_name =
        document.getElementById('studentName').value.trim();

    try {
        const response = await fetch(`${API}/students`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                student_id,
                student_name
            })
        });

        const result = await response.json();

        if (!response.ok) {
            throw new Error(result.error || result.message);
        }

        alert('Student added successfully!');

        this.reset();

        loadStudents();

    } catch (error) {
        alert(error.message);
    }
});

// Mark attendance
async function markAttendance(student_id, status, statusElement) {

    try {
        const response = await fetch(`${API}/attendance`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                student_id,
                status
            })
        });

        const result = await response.json();

        if (!response.ok) {
            throw new Error(result.error || result.message);
        }

        statusElement.textContent = status;

        alert('Attendance marked successfully!');

    } catch (error) {
        alert(error.message);
    }
}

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
loadStudents();
loadPodInfo();
