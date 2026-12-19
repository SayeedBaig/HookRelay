# HookRelay Setup Guide

## Prerequisites

- **Node.js**: v18 or higher (with `npm`)
- **MongoDB**: Local MongoDB Community Server (`mongodb://127.0.0.1:27017`) or a MongoDB Atlas cluster

---

## Step 1: Clone & Install Dependencies

```bash
# Backend dependencies
cd server
npm install

# Frontend dependencies
cd ../client
npm install
```

---

## Step 2: Configure MongoDB

### Option A: Local MongoDB (Windows / macOS / Linux)
Ensure the MongoDB service is running on port `27017`. On Windows PowerShell:
```powershell
Get-Service -Name '*mongo*'
```
Use `mongodb://127.0.0.1:27017/hookrelay` as your `MONGODB_URI`.

### Option B: MongoDB Atlas
1. Create a free M0 cluster in MongoDB Atlas.
2. Create a database user with read/write permissions.
3. Add your IP address (or `0.0.0.0/0` for local testing) to **Network Access**.
4. Copy the connection string and replace `<username>` and `<password>` in `server/.env`.

---

## Step 3: Environment Variables

Create `server/.env` from `server/.env.example`:
```env
MONGODB_URI=mongodb://127.0.0.1:27017/hookrelay
JWT_SECRET=replace_with_a_long_random_64_char_hex_secret
JWT_EXPIRES_IN=1h
CLIENT_URL=http://localhost:5173
PORT=5000
DELIVERY_TIMEOUT_MS=5000
WORKER_POLL_INTERVAL_MS=5000
WORKER_LOCK_TIMEOUT_MS=60000
WORKER_BATCH_SIZE=10
RETRY_BASE_DELAY_MS=10000
RETRY_MAX_DELAY_MS=300000
```

Create `client/.env` from `client/.env.example`:
```env
# Leave as /api in development so Vite proxies /api requests to http://127.0.0.1:5000
VITE_API_BASE_URL=/api
```

> **Note**: Never commit `.env` files to Git. They are excluded in `.gitignore`.

---

## Step 4: Start the Application

Open two terminals:

**Terminal 1 — Backend Server (`:5000`)**
```bash
cd server
npm run dev
```
Expected output:
```text
Connected to MongoDB
Server listening on port 5000
Delivery worker started (worker_...)
```

**Terminal 2 — Frontend Dev Server (`:5173`)**
```bash
cd client
npm run dev
```

Open `http://localhost:5173` in your browser, register an account, and create your first webhook source.

---

## Step 5: Production Build

```bash
cd client
npm run build
```
The compiled static bundle is output to `client/dist/`.
