const express = require('express');
const os = require('os');
const cors = require('cors');
require('dotenv').config();

const db = require('./db');

const app = express();

app.use(cors());
app.use(express.json());

// Test API
app.get('/', (req, res) => {
    res.send('Student Attendance Backend is Running!');
});

// Which pod served this request (hostname = pod name in Kubernetes)
app.get('/api/pod-info', (req, res) => {
    res.json({ backend: os.hostname() });
});

// Get all students
app.get('/api/students', async (req, res) => {
    try {
        const [rows] = await db.query(
            'SELECT * FROM students'
        );

        res.json(rows);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Add a new student
app.post('/api/students', async (req, res) => {
    try {
        const { student_id, student_name } = req.body;

        if (!student_id || !student_name) {
            return res.status(400).json({
                message: 'Student ID and name are required'
            });
        }

        await db.query(
            'INSERT INTO students (student_id, student_name) VALUES (?, ?)',
            [student_id, student_name]
        );

        res.status(201).json({
            message: 'Student added successfully'
        });

    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Mark attendance
app.post('/api/attendance', async (req, res) => {
    try {
        const { student_id, status } = req.body;

        if (!student_id || !['Present', 'Absent'].includes(status)) {
            return res.status(400).json({
                message: 'Valid student ID and attendance status are required'
            });
        }

        await db.query(
            `INSERT INTO attendance
            (student_id, attendance_date, status)
            VALUES (?, CURDATE(), ?)
            ON DUPLICATE KEY UPDATE status = ?`,
            [student_id, status, status]
        );

        res.json({
            message: 'Attendance marked successfully'
        });

    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// View attendance records
app.get('/api/attendance', async (req, res) => {
    try {
        const [rows] = await db.query(`
    SELECT
        a.attendance_id,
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
        res.status(500).json({ error: error.message });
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
