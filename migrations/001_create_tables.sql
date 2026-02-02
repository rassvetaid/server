-- Создание таблицы пользователей
CREATE TABLE users (
  id VARCHAR(21) PRIMARY KEY,
  username VARCHAR(50) UNIQUE NOT NULL,
  password_hash VARCHAR(100) NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- Создание таблицы сессий
CREATE TABLE sessions (
  session_id VARCHAR(21) PRIMARY KEY,
  user_id VARCHAR(21) REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- Создание таблицы таймеров
CREATE TABLE timers (
  id VARCHAR(21) PRIMARY KEY,
  user_id VARCHAR(21) REFERENCES users(id) ON DELETE CASCADE,
  description_time TEXT NOT NULL,
  start_time BIGINT NOT NULL,
  end_time BIGINT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- Индексы для оптимизации запросов
CREATE INDEX idx_timers_user_id ON timers(user_id);
CREATE INDEX idx_timers_is_active ON timers(is_active);
CREATE INDEX idx_sessions_user_id ON sessions(user_id);
CREATE INDEX idx_users_username ON users(username);
