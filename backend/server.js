const express = require('express');
const os = require('os');
const cors = require('cors');
require('dotenv').config();

const db = require('./db');

const app = express();

app.use(cors());
app.use(express.json());

// Minimum attendance a student must keep (percent)
const REQUIRED_PERCENT = 85;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const STATUSES = ['Present', 'Absent'];

// Turn database errors into friendly messages
function sendError(res, error) {
    if (error.code === 'ER_DUP_ENTRY') {
        return res.status(409).json({ message: 'A student with this ID already exists' });
    }
    res.status(500).json({ error: error.message });
}

/*
 * How many more classes a student must attend in a row to reach the
 * required percentage, and how many they could still miss and stay above it.
 *   needed:   smallest x with (present + x) / (total + x) >= 85%
 *   can_miss: largest  y with present / (total + y)       >= 85%
 * Integer maths avoids floating-point rounding surprises.
 */
function attendanceTargets(present, total) {
    const p = REQUIRED_PERCENT;
    const needed = Math.max(0, Math.ceil((p * total - 100 * present) / (100 - p)));
    const canMiss = Math.max(0, Math.floor((100 * present - p * total) / p));
    return { classes_needed: needed, can_miss: canMiss };
}

// Health check (used by the liveness probe)
app.get('/', (req, res) => {
    res.send('Student Attendance Backend is Running!');
});

// Which pod served this request (hostname = pod name in Kubernetes)
app.get('/api/pod-info', (req, res) => {
    res.json({ backend: os.hostname() });
});

// ---------------------------------------------------------------- students

// Get all students
app.get('/api/students', async (req, res) => {
    try {
        const [rows] = await db.query('SELECT * FROM students ORDER BY student_id');
        res.json(rows);
    } catch (error) {
        sendError(res, error);
    }
});

// Add a new student
app.post('/api/students', async (req, res) => {
    try {
        const student_id = String(req.body.student_id || '').trim();
        const student_name = String(req.body.student_name || '').trim();

        if (!student_id || !student_name) {
            return res.status(400).json({ message: 'Student ID and name are required' });
        }

        await db.query(
            'INSERT INTO students (student_id, student_name) VALUES (?, ?)',
            [student_id, student_name]
        );

        res.status(201).json({ message: 'Student added successfully' });
    } catch (error) {
        sendError(res, error);
    }
});

// Edit a student's name
app.put('/api/students/:id', async (req, res) => {
    try {
        const student_name = String(req.body.student_name || '').trim();

        if (!student_name) {
            return res.status(400).json({ message: 'Student name is required' });
        }

        const [result] = await db.query(
            'UPDATE students SET student_name = ? WHERE student_id = ?',
            [student_name, req.params.id]
        );

        if (result.affectedRows === 0) {
            return res.status(404).json({ message: 'Student not found' });
        }

        res.json({ message: 'Student updated successfully' });
    } catch (error) {
        sendError(res, error);
    }
});

// Delete a student and all of their attendance records
app.delete('/api/students/:id', async (req, res) => {
    const connection = await db.getConnection();
    try {
        await connection.beginTransaction();
        await connection.query('DELETE FROM attendance WHERE student_id = ?', [req.params.id]);
        const [result] = await connection.query('DELETE FROM students WHERE student_id = ?', [req.params.id]);
        await connection.commit();

        if (result.affectedRows === 0) {
            return res.status(404).json({ message: 'Student not found' });
        }

        res.json({ message: 'Student deleted successfully' });
    } catch (error) {
        await connection.rollback();
        sendError(res, error);
    } finally {
        connection.release();
    }
});

// Full attendance history of one student, newest first
app.get('/api/students/:id/attendance', async (req, res) => {
    try {
        const [rows] = await db.query(
            `SELECT attendance_id,
                    DATE_FORMAT(attendance_date, '%Y-%m-%d') AS attendance_date,
                    status
             FROM attendance
             WHERE student_id = ?
             ORDER BY attendance_date DESC`,
            [req.params.id]
        );
        res.json(rows);
    } catch (error) {
        sendError(res, error);
    }
});

// -------------------------------------------------------------- attendance

// Mark attendance for a date (today if no date is given).
// Marking the same student on the same date again changes the status.
app.post('/api/attendance', async (req, res) => {
    try {
        const { student_id, status } = req.body;
        const date = req.body.date;

        if (!student_id || !STATUSES.includes(status)) {
            return res.status(400).json({
                message: 'Valid student ID and attendance status are required'
            });
        }

        if (date !== undefined && !DATE_RE.test(date)) {
            return res.status(400).json({ message: 'Date must be in YYYY-MM-DD format' });
        }

        if (date) {
            const [[{ future }]] = await db.query('SELECT ? > CURDATE() AS future', [date]);
            if (future) {
                return res.status(400).json({ message: 'Attendance cannot be marked for a future date' });
            }
        }

        await db.query(
            `INSERT INTO attendance (student_id, attendance_date, status)
             VALUES (?, COALESCE(?, CURDATE()), ?)
             ON DUPLICATE KEY UPDATE status = VALUES(status)`,
            [student_id, date || null, status]
        );

        res.json({ message: 'Attendance marked successfully' });
    } catch (error) {
        if (error.code === 'ER_NO_REFERENCED_ROW_2') {
            return res.status(404).json({ message: 'Student not found' });
        }
        sendError(res, error);
    }
});

// View all attendance records
app.get('/api/attendance', async (req, res) => {
    try {
        const [rows] = await db.query(`
            SELECT a.attendance_id,
                   s.student_id,
                   s.student_name,
                   DATE_FORMAT(a.attendance_date, '%Y-%m-%d') AS attendance_date,
                   a.status
            FROM attendance a
            JOIN students s ON a.student_id = s.student_id
            ORDER BY a.attendance_date DESC
        `);
        res.json(rows);
    } catch (error) {
        sendError(res, error);
    }
});

// Change the status of one attendance record
app.put('/api/attendance/:id', async (req, res) => {
    try {
        const { status } = req.body;

        if (!STATUSES.includes(status)) {
            return res.status(400).json({ message: 'Status must be Present or Absent' });
        }

        const [result] = await db.query(
            'UPDATE attendance SET status = ? WHERE attendance_id = ?',
            [status, req.params.id]
        );

        if (result.affectedRows === 0) {
            return res.status(404).json({ message: 'Attendance record not found' });
        }

        res.json({ message: 'Attendance updated successfully' });
    } catch (error) {
        sendError(res, error);
    }
});

// Delete one attendance record
app.delete('/api/attendance/:id', async (req, res) => {
    try {
        const [result] = await db.query('DELETE FROM attendance WHERE attendance_id = ?', [req.params.id]);

        if (result.affectedRows === 0) {
            return res.status(404).json({ message: 'Attendance record not found' });
        }

        res.json({ message: 'Attendance record deleted' });
    } catch (error) {
        sendError(res, error);
    }
});

// ----------------------------------------------------------------- summary

// Per-student attendance summary.
// ?date=YYYY-MM-DD also returns each student's status on that date (default today).
app.get('/api/summary', async (req, res) => {
    try {
        const date = req.query.date;

        if (date !== undefined && !DATE_RE.test(date)) {
            return res.status(400).json({ message: 'Date must be in YYYY-MM-DD format' });
        }

        const [rows] = await db.query(
            `SELECT s.student_id,
                    s.student_name,
                    COUNT(a.attendance_id) AS total,
                    COALESCE(SUM(a.status = 'Present'), 0) AS present,
                    COALESCE(SUM(a.status = 'Absent'), 0) AS absent,
                    GROUP_CONCAT(
                        CASE WHEN a.status = 'Absent'
                             THEN DATE_FORMAT(a.attendance_date, '%Y-%m-%d') END
                        ORDER BY a.attendance_date DESC
                    ) AS absent_dates,
                    MAX(CASE WHEN a.attendance_date = COALESCE(?, CURDATE())
                             THEN a.status END) AS status_on_date
             FROM students s
             LEFT JOIN attendance a ON a.student_id = s.student_id
             GROUP BY s.student_id, s.student_name
             ORDER BY s.student_id`,
            [date || null]
        );

        const [[{ selected_date }]] = await db.query(
            "SELECT DATE_FORMAT(COALESCE(?, CURDATE()), '%Y-%m-%d') AS selected_date",
            [date || null]
        );

        const students = rows.map(row => {
            const total = Number(row.total);
            const present = Number(row.present);
            return {
                student_id: row.student_id,
                student_name: row.student_name,
                total,
                present,
                absent: Number(row.absent),
                percentage: total ? Math.round((present / total) * 1000) / 10 : null,
                absent_dates: row.absent_dates ? row.absent_dates.split(',') : [],
                status_on_date: row.status_on_date || null,
                ...attendanceTargets(present, total)
            };
        });

        res.json({ required_percent: REQUIRED_PERCENT, date: selected_date, students });
    } catch (error) {
        sendError(res, error);
    }
});

// Start server after checking database connection
const PORT = process.env.PORT || 5000;

db.getConnection()
    .then(connection => {
        console.log('MariaDB connected successfully!');
        connection.release();

        app.listen(PORT, () => {
            console.log(`Server running on port ${PORT}`);
        });
    })
    .catch(error => {
        console.error('Database connection failed:', error.message);
        process.exit(1); // let Docker/Kubernetes restart the container
    });
