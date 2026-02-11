<?php
namespace App;

class Auth
{
    private Database $db;

    public function __construct()
    {
        $this->db = Database::getInstance();
    }

    public function register(string $username, string $password, string $displayName): array
    {
        $username = trim(strtolower($username));
        $displayName = trim($displayName);

        if (strlen($username) < 3 || strlen($username) > 50) {
            return ['error' => 'Имя пользователя должно быть от 3 до 50 символов'];
        }
        if (strlen($password) < 6) {
            return ['error' => 'Пароль должен быть не менее 6 символов'];
        }
        if (empty($displayName)) {
            return ['error' => 'Укажите отображаемое имя'];
        }

        $existing = $this->db->fetchOne('SELECT id FROM users WHERE username = $1', [$username]);
        if ($existing) {
            return ['error' => 'Пользователь с таким именем уже существует'];
        }

        $colors = ['#6366f1', '#ec4899', '#14b8a6', '#f59e0b', '#ef4444', '#8b5cf6', '#06b6d4', '#84cc16'];
        $color = $colors[array_rand($colors)];
        $hash = password_hash($password, PASSWORD_BCRYPT);

        $this->db->query(
            'INSERT INTO users (username, password_hash, display_name, avatar_color) VALUES ($1, $2, $3, $4)',
            [$username, $hash, $displayName, $color]
        );

        $user = $this->db->fetchOne('SELECT id, username, display_name, avatar_color FROM users WHERE username = $1', [$username]);

        return ['success' => true, 'user' => $user];
    }

    public function login(string $username, string $password): array
    {
        $username = trim(strtolower($username));
        $user = $this->db->fetchOne('SELECT * FROM users WHERE username = $1', [$username]);

        if (!$user || !password_verify($password, $user['password_hash'])) {
            return ['error' => 'Неверное имя пользователя или пароль'];
        }

        $this->db->query('UPDATE users SET is_online = TRUE, last_seen = NOW() WHERE id = $1', [$user['id']]);

        return [
            'success' => true,
            'user' => [
                'id' => $user['id'],
                'username' => $user['username'],
                'display_name' => $user['display_name'],
                'avatar_color' => $user['avatar_color'],
            ]
        ];
    }

    public function logout(int $userId): void
    {
        $this->db->query('UPDATE users SET is_online = FALSE, last_seen = NOW() WHERE id = $1', [$userId]);
    }

    public function getUser(int $userId): ?array
    {
        return $this->db->fetchOne(
            'SELECT id, username, display_name, avatar_color, is_online, last_seen FROM users WHERE id = $1',
            [$userId]
        );
    }
}
