const express = require("express");
const { nanoid } = require("nanoid");
const bcrypt = require("bcrypt");
const app = express();
const db = require("./db");
const WebSocket = require('ws');
const http = require('http');

app.use(express.json());

const generateSessionId = () => nanoid();

// Middleware для проверки авторизации
const requireAuth = async (req, res, next) => {
  let sessionId = null;

  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    sessionId = authHeader.substring(7);
  } else if (req.query.sessionId) {
    sessionId = req.query.sessionId;
  } else if (req.headers['x-session-id']) {
    sessionId = req.headers['x-session-id'];
  }

  if (!sessionId) {
    return res.status(401).json({ error: "Unauthorized - No session ID provided" });
  }

  try {
    const result = await db.query(
      "SELECT user_id FROM sessions WHERE session_id = $1",
      [sessionId]
    );

    if (result.rows.length === 0) {
      return res.status(401).json({ error: "Unauthorized - Invalid session" });
    }

    const userId = result.rows[0].user_id;

    const userResult = await db.query(
      "SELECT id, username FROM users WHERE id = $1",
      [userId]
    );

    if (userResult.rows.length === 0) {
      await db.query("DELETE FROM sessions WHERE session_id = $1", [sessionId]);
      return res.status(401).json({ error: "Unauthorized - User not found" });
    }

    req.user = userResult.rows[0];
    next();
  } catch (error) {
    console.error("Auth error:", error);
    return res.status(500).json({ error: "Internal server error" });
  }
};

// Хранилище WebSocket соединений
const connections = new Map(); // userId -> Set(ws connections)

// Функция для получения таймеров пользователя
async function getTimersForUser(userId, isActive = null) {
  let query = `SELECT id, description_time, start_time, end_time, is_active FROM timers WHERE user_id = $1`;
  const params = [userId];

  if (isActive !== null) {
    query += ` AND is_active = $2`;
    params.push(isActive);
  }

  query += ` ORDER BY start_time DESC`;

  const result = await db.query(query, params);
  const now = Date.now();

  return result.rows.map((timer) => {
    const start = Number(timer.start_time);
    const end = timer.end_time ? Number(timer.end_time) : null;

    const timerObj = {
      id: timer.id,
      description: timer.description_time,
      start: start,
      isActive: timer.is_active,
    };

    if (timer.is_active) {
      timerObj.progress = now - start;
    } else if (end) {
      timerObj.end = end;
      timerObj.duration = end - start;
    }

    return timerObj;
  });
}

// Функция для отправки сообщений пользователю
async function sendToUser(userId, type, data) {
  const userConnections = connections.get(userId);
  if (!userConnections) return;

  const message = JSON.stringify({ type, data });

  userConnections.forEach(ws => {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(message);
    }
  });
}

// Регистрация
app.post("/signup", async (req, res) => {
  const { username, password } = req.body;

  if (!username || !password) {
    return res.status(400).json({ error: "Username and password are required" });
  }

  try {
    const userExists = await db.query(
      "SELECT id FROM users WHERE username = $1",
      [username]
    );

    if (userExists.rows.length > 0) {
      return res.status(409).json({ error: "User already exists" });
    }

    const saltRounds = 10;
    const passwordHash = await bcrypt.hash(password, saltRounds);
    const userId = nanoid();

    await db.query(
      "INSERT INTO users (id, username, password_hash) VALUES ($1, $2, $3)",
      [userId, username, passwordHash]
    );

    const sessionId = generateSessionId();
    await db.query(
      "INSERT INTO sessions (session_id, user_id) VALUES ($1, $2)",
      [sessionId, userId]
    );

    res.status(201).json({ sessionId, userId });
  } catch (error) {
    console.error("Error during signup:", error);
    res.status(500).json({ error: "Registration error" });
  }
});

// Вход
app.post("/login", async (req, res) => {
  const { username, password } = req.body;

  if (!username || !password) {
    return res.status(400).json({ error: "Username and password are required" });
  }

  try {
    const userResult = await db.query(
      "SELECT id, username, password_hash FROM users WHERE username = $1",
      [username]
    );

    if (userResult.rows.length === 0) {
      return res.status(401).json({ error: "Invalid username or password" });
    }

    const user = userResult.rows[0];
    const isPasswordCorrect = await bcrypt.compare(password, user.password_hash);

    if (!isPasswordCorrect) {
      return res.status(401).json({ error: "Invalid username or password" });
    }

    const sessionId = generateSessionId();
    await db.query(
      "INSERT INTO sessions (session_id, user_id) VALUES ($1, $2)",
      [sessionId, user.id]
    );

    res.json({ sessionId, userId: user.id });
  } catch (error) {
    console.error("Error during login:", error);
    res.status(500).json({ error: "Login error" });
  }
});

// Выход
app.post("/logout", async (req, res) => {
  let sessionId = null;

  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    sessionId = authHeader.substring(7);
  } else if (req.query.sessionId) {
    sessionId = req.query.sessionId;
  } else if (req.headers['x-session-id']) {
    sessionId = req.headers['x-session-id'];
  }

  if (!sessionId) {
    return res.status(400).json({ error: "No session ID provided" });
  }

  try {
    const result = await db.query(
      "DELETE FROM sessions WHERE session_id = $1",
      [sessionId]
    );

    if (result.rowCount === 0) {
      return res.status(404).json({ error: "Session not found" });
    }

    res.json({ message: "Logged out successfully" });
  } catch (error) {
    console.error("Error during logout:", error);
    res.status(500).json({ error: "Logout error" });
  }
});

// API: Получение таймеров
app.get("/api/timers", requireAuth, async (req, res) => {
  try {
    const isActive = req.query.isActive === "true";
    const timers = await getTimersForUser(req.user.id, isActive);
    res.json(timers);
  } catch (error) {
    console.error("Error fetching timers:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

// API: Создание нового таймера
app.post("/api/timers", requireAuth, async (req, res) => {
  const { description } = req.body;

  if (!description || description.trim() === "") {
    return res.status(400).json({ error: "Description is required" });
  }

  try {
    const id = nanoid();
    const startTime = Date.now();

    await db.query(
      "INSERT INTO timers (id, user_id, description_time, start_time, is_active) VALUES ($1, $2, $3, $4, $5)",
      [id, req.user.id, description.trim(), startTime, true]
    );

    const timer = {
      id,
      description: description.trim(),
      start: startTime,
      isActive: true,
      progress: 0
    };

    // Отправляем обновление всем подключениям пользователя
    const allTimers = await getTimersForUser(req.user.id, null);
    const activeTimers = await getTimersForUser(req.user.id, true);

    await sendToUser(req.user.id, 'all_timers', allTimers);
    await sendToUser(req.user.id, 'active_timers', activeTimers);

    res.status(201).json(timer);
  } catch (error) {
    console.error("Error creating timer:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

// API: Остановка таймера
app.post("/api/timers/:id/stop", requireAuth, async (req, res) => {
  const { id } = req.params;
  const userId = req.user.id;

  try {
    const timerResult = await db.query(
      "SELECT * FROM timers WHERE id = $1 AND user_id = $2",
      [id, userId]
    );

    if (timerResult.rows.length === 0) {
      return res.status(404).json({ error: "Timer not found" });
    }

    const timer = timerResult.rows[0];

    if (!timer.is_active) {
      return res.status(400).json({ error: "Timer is already stopped" });
    }

    const endTime = Date.now();
    const duration = endTime - Number(timer.start_time);

    await db.query(
      "UPDATE timers SET end_time = $1, is_active = false WHERE id = $2",
      [endTime, id]
    );

    // Отправляем обновление всем подключениям пользователя
    const allTimers = await getTimersForUser(userId, null);
    const activeTimers = await getTimersForUser(userId, true);

    await sendToUser(userId, 'all_timers', allTimers);
    await sendToUser(userId, 'active_timers', activeTimers);

    res.json({
      id: timer.id,
      description: timer.description_time,
      start: Number(timer.start_time),
      end: endTime,
      duration: duration,
      isActive: false
    });
  } catch (error) {
    console.error("Error stopping timer:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

// Корневой маршрут
app.get("/", (req, res) => {
  const isProduction = process.env.NODE_ENV === 'production';
  const protocol = isProduction ? 'wss' : 'ws';
  const host = req.get('host');
  const wsEndpoint = isProduction ? `${protocol}://${host}` : `${protocol}://${host}`;

  res.json({
    message: "Timer API with WebSocket is running",
    version: "1.0.0",
    environment: isProduction ? "production" : "development",
    wsEndpoint: wsEndpoint,
    endpoints: {
      auth: ["POST /signup", "POST /login", "POST /logout"],
      timers: ["GET /api/timers", "POST /api/timers", "POST /api/timers/:id/stop"]
    }
  });
});

const port = process.env.PORT || 3000;

// Создаем HTTP сервер
const server = http.createServer(app);

// Создаем WebSocket сервер
const wss = new WebSocket.Server({ server });

// Обработка WebSocket соединений
wss.on('connection', async (ws, req) => {
  try {
    // Извлекаем sessionId из query параметров
    const url = new URL(req.url, `http://${req.headers.host}`);
    const sessionId = url.searchParams.get('sessionId');

    if (!sessionId) {
      ws.close(1008, 'No sessionId provided');
      return;
    }

    // Проверяем сессию
    const result = await db.query(
      "SELECT user_id FROM sessions WHERE session_id = $1",
      [sessionId]
    );

    if (result.rows.length === 0) {
      ws.close(1008, 'Invalid session');
      return;
    }

    const userId = result.rows[0].user_id;

    // Проверяем пользователя
    const userResult = await db.query(
      "SELECT id, username FROM users WHERE id = $1",
      [userId]
    );

    if (userResult.rows.length === 0) {
      ws.close(1008, 'User not found');
      return;
    }

    // Сохраняем соединение
    if (!connections.has(userId)) {
      connections.set(userId, new Set());
    }
    connections.get(userId).add(ws);

    // Отправляем начальный список всех таймеров
    const allTimers = await getTimersForUser(userId, null);
    ws.send(JSON.stringify({ type: 'all_timers', data: allTimers }));

    // Обработка закрытия соединения
    ws.on('close', () => {
      if (connections.has(userId)) {
        connections.get(userId).delete(ws);
        if (connections.get(userId).size === 0) {
          connections.delete(userId);
        }
      }
    });

    ws.on('error', (error) => {
      console.error('WebSocket error:', error);
    });

  } catch (error) {
    console.error('WebSocket connection error:', error);
    ws.close(1011, 'Internal server error');
  }
});

// Интервал для отправки активных таймеров каждую секунду
setInterval(async () => {
  for (const [userId, userConnections] of connections.entries()) {
    if (userConnections.size > 0) {
      try {
        const activeTimers = await getTimersForUser(userId, true);
        const message = JSON.stringify({ type: 'active_timers', data: activeTimers });

        userConnections.forEach(ws => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(message);
          }
        });
      } catch (error) {
        console.error('Error sending active timers:', error);
      }
    }
  }
}, 1000);

// Запуск миграций и сервера
require("./migrate")()
  .then(() => {
    server.listen(port, () => {
      console.log(`HTTP Server listening on http://localhost:${port}`);
      console.log(`WebSocket Server listening on ws://localhost:${port}`);
    });
  })
  .catch((error) => {
    console.error("Failed to run migrations:", error);
    process.exit(1);
  });
