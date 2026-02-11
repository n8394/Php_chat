<?php
namespace App;

class Router
{
    public function handleRequest(): void
    {
        session_start();
        $method = $_SERVER['REQUEST_METHOD'];
        $uri = parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH);

        header('Content-Type: application/json');
        header('Cache-Control: no-cache, no-store, must-revalidate');

        if (str_starts_with($uri, '/api/')) {
            $this->handleApi($method, $uri);
            return;
        }

        if ($uri === '/sse') {
            $this->handleSSE();
            return;
        }

        header('Content-Type: text/html');
        $this->serveStatic($uri);
    }

    private function handleApi(string $method, string $uri): void
    {
        $body = json_decode(file_get_contents('php://input'), true) ?? [];
        $auth = new Auth();
        $messenger = new Messenger();

        match (true) {
            $method === 'POST' && $uri === '/api/register' => $this->json(
                $auth->register($body['username'] ?? '', $body['password'] ?? '', $body['display_name'] ?? '')
            ),

            $method === 'POST' && $uri === '/api/login' => $this->handleLogin($auth, $body),

            $method === 'POST' && $uri === '/api/logout' => $this->handleLogout($auth),

            $method === 'GET' && $uri === '/api/me' => $this->handleMe($auth),

            $method === 'GET' && $uri === '/api/conversations' => $this->requireAuth(
                fn($uid) => $this->json($messenger->getUserConversations($uid))
            ),

            $method === 'GET' && str_starts_with($uri, '/api/messages/') => $this->requireAuth(
                function ($uid) use ($uri, $messenger) {
                    $convId = (int)basename($uri);
                    $offset = (int)($_GET['offset'] ?? 0);
                    $this->json($messenger->getMessages($convId, $uid, 50, $offset));
                }
            ),

            $method === 'POST' && $uri === '/api/messages/send' => $this->requireAuth(
                fn($uid) => $this->json($messenger->sendMessage($body['conversation_id'] ?? 0, $uid, $body['content'] ?? ''))
            ),

            $method === 'GET' && $uri === '/api/users/search' => $this->requireAuth(
                fn($uid) => $this->json($messenger->searchUsers($_GET['q'] ?? '', $uid))
            ),

            $method === 'POST' && $uri === '/api/conversations/direct' => $this->requireAuth(
                function ($uid) use ($body, $messenger) {
                    $targetUserId = (int)($body['user_id'] ?? 0);
                    $result = $messenger->getOrCreateDirectConversation($uid, $targetUserId);
                    if (is_array($result) && isset($result['error'])) {
                        $this->json($result, 400);
                    } else {
                        $this->json(['conversation_id' => $result]);
                    }
                }
            ),

            $method === 'POST' && $uri === '/api/conversations/group' => $this->requireAuth(
                function ($uid) use ($body, $messenger) {
                    $name = $body['name'] ?? '';
                    $memberIds = $body['member_ids'] ?? [];
                    $this->json($messenger->createGroupConversation($name, $uid, $memberIds));
                }
            ),

            $method === 'POST' && $uri === '/api/conversations/members' => $this->requireAuth(
                function ($uid) use ($body, $messenger) {
                    $convId = (int)($body['conversation_id'] ?? 0);
                    $memberIds = $body['member_ids'] ?? [];
                    $this->json($messenger->addMembersToConversation($convId, $uid, $memberIds));
                }
            ),

            $method === 'GET' && str_starts_with($uri, '/api/conversations/members/') => $this->requireAuth(
                function ($uid) use ($uri, $messenger) {
                    $convId = (int)basename($uri);
                    $this->json($messenger->getConversationMembers($convId, $uid));
                }
            ),

            $method === 'GET' && $uri === '/api/poll' => $this->handlePoll($messenger),

            default => $this->json(['error' => 'Not found'], 404),
        };
    }

    private function handleLogin(Auth $auth, array $body): void
    {
        $result = $auth->login($body['username'] ?? '', $body['password'] ?? '');
        if (isset($result['success'])) {
            $_SESSION['user_id'] = $result['user']['id'];
        }
        $this->json($result);
    }

    private function handleLogout(Auth $auth): void
    {
        if (isset($_SESSION['user_id'])) {
            $auth->logout($_SESSION['user_id']);
            unset($_SESSION['user_id']);
        }
        session_destroy();
        $this->json(['success' => true]);
    }

    private function handleMe(Auth $auth): void
    {
        if (!isset($_SESSION['user_id'])) {
            $this->json(['error' => 'Not authenticated'], 401);
            return;
        }
        $user = $auth->getUser($_SESSION['user_id']);
        if (!$user) {
            $this->json(['error' => 'User not found'], 404);
            return;
        }
        $this->json(['user' => $user]);
    }

    private function handlePoll(Messenger $messenger): void
    {
        if (!isset($_SESSION['user_id'])) {
            $this->json(['error' => 'Not authenticated'], 401);
            return;
        }
        $userId = $_SESSION['user_id'];
        $since = $_GET['since'] ?? date('Y-m-d H:i:s', time() - 5);
        $conversationId = isset($_GET['conversation_id']) ? (int)$_GET['conversation_id'] : null;

        if ($conversationId && isset($_GET['after_id'])) {
            $messages = $messenger->getNewMessages($conversationId, (int)$_GET['after_id'], $userId);
        } else {
            $messages = $messenger->getAllNewMessages($userId, $since);
        }

        $this->json([
            'messages' => $messages,
            'timestamp' => date('Y-m-d H:i:s'),
        ]);
    }

    private function handleSSE(): void
    {
        if (!isset($_SESSION['user_id'])) {
            http_response_code(401);
            echo "data: {\"error\":\"Not authenticated\"}\n\n";
            return;
        }

        header('Content-Type: text/event-stream');
        header('Cache-Control: no-cache');
        header('Connection: keep-alive');
        header('X-Accel-Buffering: no');

        $userId = $_SESSION['user_id'];
        $messenger = new Messenger();
        $lastCheck = date('Y-m-d H:i:s');

        ob_end_flush();

        echo "data: {\"type\":\"connected\"}\n\n";
        flush();

        $maxTime = 25;
        $start = time();

        while ((time() - $start) < $maxTime) {
            $messages = $messenger->getAllNewMessages($userId, $lastCheck);
            if (!empty($messages)) {
                $lastCheck = date('Y-m-d H:i:s');
                echo "data: " . json_encode(['type' => 'messages', 'data' => $messages]) . "\n\n";
                flush();
            }

            echo ": heartbeat\n\n";
            flush();

            if (connection_aborted()) break;
            usleep(800000);
        }

        echo "data: {\"type\":\"reconnect\"}\n\n";
        flush();
    }

    private function requireAuth(callable $handler): void
    {
        if (!isset($_SESSION['user_id'])) {
            $this->json(['error' => 'Not authenticated'], 401);
            return;
        }
        $handler($_SESSION['user_id']);
    }

    private function json(mixed $data, int $code = 200): void
    {
        http_response_code($code);
        echo json_encode($data, JSON_UNESCAPED_UNICODE);
    }

    private function serveStatic(string $uri): void
    {
        if ($uri === '/' || $uri === '') {
            $uri = '/index.html';
        }

        $file = __DIR__ . '/../public' . $uri;

        if (!file_exists($file)) {
            $file = __DIR__ . '/../public/index.html';
        }

        $ext = pathinfo($file, PATHINFO_EXTENSION);
        $mimeTypes = [
            'html' => 'text/html',
            'css' => 'text/css',
            'js' => 'application/javascript',
            'json' => 'application/json',
            'png' => 'image/png',
            'jpg' => 'image/jpeg',
            'svg' => 'image/svg+xml',
            'ico' => 'image/x-icon',
        ];

        header('Content-Type: ' . ($mimeTypes[$ext] ?? 'application/octet-stream'));
        readfile($file);
    }
}
