# Containerized Student Attendance System

A three-tier student attendance application, containerized with **Docker** and deployed on **Kubernetes** (minikube).

## Architecture

```
            Browser
               │  http://<minikube-ip>:30080
               ▼
 ┌─────────────────────────────┐
 │ Service: frontend (NodePort)│   Tier 1 – Presentation
 │ Deployment: frontend ×2     │   Nginx: serves HTML/CSS/JS,
 └──────────────┬──────────────┘   proxies /api/ → backend:5000
                ▼
 ┌─────────────────────────────┐
 │ Service: backend (ClusterIP)│   Tier 2 – Application
 │ Deployment: backend ×2      │   Node.js + Express REST API
 └──────────────┬──────────────┘
                ▼
 ┌─────────────────────────────┐
 │ Service: database (ClusterIP)│  Tier 3 – Data
 │ Deployment: database ×1     │   MariaDB 10.11
 │ PVC: db-pvc (1Gi)           │   data survives pod restarts
 └─────────────────────────────┘
```

Only the frontend is reachable from outside the cluster, through the **Ingress** (`http://attendance.local`) or the NodePort (`:30080`). The backend and database are internal (ClusterIP). The backend is autoscaled from 2 to 6 pods by a **HorizontalPodAutoscaler**.

Images are published on Docker Hub:
- [`dhanushreekj/attendance-frontend`](https://hub.docker.com/r/dhanushreekj/attendance-frontend)
- [`dhanushreekj/attendance-backend`](https://hub.docker.com/r/dhanushreekj/attendance-backend)

## Project structure

```
frontend/      index.html, style.css, script.js, nginx.conf, Dockerfile
backend/       server.js, db.js, package.json, Dockerfile
database/      init.sql  (schema + sample data)
docker-compose.yml       run all three tiers with Docker only
k8s/
  00-namespace.yaml        namespace "attendance"
  01-secret.yaml           DB passwords (Secret)
  02-configmap.yaml        DB host/port/name, backend port (ConfigMap)
  03-db-init-configmap.yaml  init.sql mounted into MariaDB
  04-database.yaml         PVC + Deployment + Service
  05-backend.yaml          Deployment (replicas set by HPA) + Service
  06-frontend.yaml         Deployment (2 replicas) + NodePort Service
  07-ingress.yaml          Ingress: http://attendance.local -> frontend
  08-backend-hpa.yaml      HorizontalPodAutoscaler: backend 2-6 pods at 50% CPU
```

## Features

- Add, edit and delete students; search by ID or name
- Mark Present / Absent for today or any past date (pick the date above the list)
- Summary cards: total students, present / absent on the chosen date, students below 85%
- Attendance % bar per student, plus how many classes in a row they must attend to reach **85%**, or how many they can still miss
- Details window: dates absent and full history, where any record can be changed or removed
- Footer shows which frontend and backend pod served the page (load balancing)

## REST API

| Method | Endpoint | Purpose |
|--------|----------|---------|
| GET    | `/api/students` | List students |
| POST   | `/api/students` | Add student `{student_id, student_name}` |
| PUT    | `/api/students/:id` | Rename student `{student_name}` |
| DELETE | `/api/students/:id` | Delete student and their attendance |
| GET    | `/api/students/:id/attendance` | One student's attendance history |
| POST   | `/api/attendance` | Mark attendance `{student_id, status, date?}` (date defaults to today; same day again = change) |
| GET    | `/api/attendance` | All attendance records |
| PUT    | `/api/attendance/:id` | Change one record's status `{status}` |
| DELETE | `/api/attendance/:id` | Remove one record |
| GET    | `/api/summary?date=YYYY-MM-DD` | Per-student totals, %, absent dates, classes needed for 85%, status on the date |
| GET    | `/api/pod-info` | Name of the backend pod that answered |

**85% rule:** with `P` classes present out of `T`, a student needs `ceil((85·T − 100·P) / 15)` more classes in a row to reach 85%, and can miss `floor((100·P − 85·T) / 85)` classes while staying at or above it.

## Run with Docker Compose

```bash
docker compose up --build
```
Open http://localhost:8080

## Deploy on Kubernetes (minikube)

```bash
# 1. Start the cluster
minikube start

# 2. Enable the addons used by the Ingress and the autoscaler
minikube addons enable ingress
minikube addons enable metrics-server

# 3. Deploy (images are pulled from Docker Hub)
kubectl apply -f k8s/00-namespace.yaml
kubectl apply -f k8s/

# 4. Check status
kubectl get all,ingress,hpa -n attendance

# 5. Map the hostname to minikube (one time)
echo "$(minikube ip) attendance.local" | sudo tee -a /etc/hosts
```

Open **http://attendance.local**, or `http://$(minikube ip):30080` through the NodePort.

### Build and publish the images

```bash
docker build -t dhanushreekj/attendance-backend:1.3 ./backend
docker build -t dhanushreekj/attendance-frontend:1.4 ./frontend
docker push dhanushreekj/attendance-backend:1.3
docker push dhanushreekj/attendance-frontend:1.4
```

## Kubernetes features demonstrated

- **Deployments & ReplicaSets**: 2 frontend replicas, 2–6 backend replicas
- **Ingress**: hostname-based routing (`attendance.local`) through the NGINX ingress controller
- **HorizontalPodAutoscaler**: backend scales out under CPU load and back in when idle
- **Rolling updates & rollback**: new image versions roll out with zero downtime
- **Container registry**: images published on Docker Hub and pulled by the cluster
- **Services**: NodePort (external) for the frontend, ClusterIP (internal) for the backend and database; pods find each other by Service name (DNS)
- **ConfigMap & Secret**: configuration and credentials kept out of the images
- **PersistentVolumeClaim**: database data survives pod deletion
- **Init container**: backend waits until the database is reachable
- **Readiness/liveness probes**: traffic goes only to healthy pods; unhealthy ones restart
- **Resource requests/limits** on every container

## Demo commands

```bash
# Self-healing: delete pods and watch new ones replace them
kubectl delete pod -l app=backend -n attendance
kubectl get pods -n attendance -w

# Autoscaling: generate load, watch the backend grow from 2 to 6 pods
kubectl run load-generator -n attendance --image=busybox:1.36 --restart=Never -- \
  sh -c 'for i in 1 2 3 4 5 6 7 8; do (while true; do wget -q -O- http://backend:5000/api/students >/dev/null; done) & done; wait'
kubectl get hpa backend-hpa -n attendance -w
# stop the load; about 1 minute later it scales back to 2
kubectl delete pod load-generator -n attendance

# Manual scaling (frontend; the backend is managed by the HPA)
kubectl scale deployment frontend --replicas=3 -n attendance

# Rolling update history and rollback
kubectl rollout history deployment frontend -n attendance
kubectl rollout undo deployment frontend -n attendance

# Persistence: restart the DB, data is still there
kubectl rollout restart deployment database -n attendance

# Logs
kubectl logs deploy/backend -n attendance
```

## Clean up

```bash
kubectl delete namespace attendance
minikube stop
```
