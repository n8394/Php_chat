<?php
namespace App;

class Messenger
{
    private Database $db;

    public function __construct()
    {
        $this->db = Database::getInstance();
    }

    public function getOrCreateDirectConversation(int $userId1, int $userId2): array|int
    {
        $targetUser = $this->db->fetchOne('SELECT id FROM users WHERE id = $1', [$userId2]);
        if (!$targetUser) {
            return ['error' => 'Пользователь не найден'];
        }

        $existing = $this->db->fetchOne(
            'SELECT cm1.conversation_id FROM conversation_members cm1
             JOIN conversation_members cm2 ON cm1.conversation_id = cm2.conversation_id
             JOIN conversations c ON c.id = cm1.conversation_id
             WHERE cm1.user_id = $1 AND cm2.user_id = $2 AND c.is_group = FALSE',
            [$userId1, $userId2]
        );

        if ($existing) {
            return $existing['conversation_id'];
        }

        $this->db->query('INSERT INTO conversations (is_group) VALUES (FALSE)');
        $convId = (int)$this->db->getPdo()->lastInsertId('conversations_id_seq');

        $this->db->query(
            'INSERT INTO conversation_members (conversation_id, user_id) VALUES ($1, $2), ($1, $3)',
            [$convId, $userId1, $userId2]
        );

        return $convId;
    }

    public function createGroupConversation(string $name, int $creatorId, array $memberIds): array
    {
        $name = trim($name);
        if (empty($name)) {
            return ['error' => 'Укажите название группы'];
        }
        if (count($memberIds) < 1) {
            return ['error' => 'Добавьте хотя бы одного участника'];
        }

        $allMembers = array_unique(array_merge([$creatorId], $memberIds));

        foreach ($memberIds as $mid) {
            $exists = $this->db->fetchOne('SELECT id FROM users WHERE id = $1', [(int)$mid]);
            if (!$exists) {
                return ['error' => 'Пользователь не найден: ' . $mid];
            }
        }

        $this->db->query('INSERT INTO conversations (name, is_group) VALUES ($1, TRUE)', [$name]);
        $convId = (int)$this->db->getPdo()->lastInsertId('conversations_id_seq');

        foreach ($allMembers as $memberId) {
            $this->db->query(
                'INSERT INTO conversation_members (conversation_id, user_id) VALUES ($1, $2)',
                [$convId, (int)$memberId]
            );
        }

        $this->db->query(
            'INSERT INTO messages (conversation_id, user_id, content, message_type) VALUES ($1, $2, $3, $4)',
            [$convId, $creatorId, 'создал(а) группу «' . $name . '»', 'system']
        );

        return ['success' => true, 'conversation_id' => $convId];
    }

    public function getUserConversations(int $userId): array
    {
        $conversations = $this->db->fetchAll(
            'SELECT c.id, c.name, c.is_group, c.created_at
             FROM conversations c
             JOIN conversation_members cm ON cm.conversation_id = c.id
             WHERE cm.user_id = $1
             ORDER BY c.created_at DESC',
            [$userId]
        );

        $result = [];
        foreach ($conversations as $conv) {
            $members = $this->db->fetchAll(
                'SELECT u.id, u.username, u.display_name, u.avatar_color, u.is_online
                 FROM users u
                 JOIN conversation_members cm ON cm.user_id = u.id
                 WHERE cm.conversation_id = $1',
                [$conv['id']]
            );

            $lastMessage = $this->db->fetchOne(
                'SELECT m.*, u.display_name as sender_name
                 FROM messages m
                 JOIN users u ON u.id = m.user_id
                 WHERE m.conversation_id = $1
                 ORDER BY m.created_at DESC LIMIT 1',
                [$conv['id']]
            );

            $unread = $this->db->fetchOne(
                'SELECT COUNT(*) as cnt FROM messages
                 WHERE conversation_id = $1 AND user_id != $2
                 AND created_at > COALESCE(
                     (SELECT last_seen FROM users WHERE id = $2),
                     \'1970-01-01\'
                 )',
                [$conv['id'], $userId]
            );

            $otherUser = null;
            if (!$conv['is_group']) {
                foreach ($members as $m) {
                    if ($m['id'] != $userId) {
                        $otherUser = $m;
                        break;
                    }
                }
            }

            $result[] = [
                'id' => $conv['id'],
                'name' => $conv['is_group'] ? $conv['name'] : ($otherUser['display_name'] ?? 'Unknown'),
                'is_group' => $conv['is_group'],
                'members' => $members,
                'last_message' => $lastMessage,
                'other_user' => $otherUser,
                'unread_count' => (int)($unread['cnt'] ?? 0),
            ];
        }

        usort($result, function ($a, $b) {
            $aTime = $a['last_message']['created_at'] ?? '1970-01-01';
            $bTime = $b['last_message']['created_at'] ?? '1970-01-01';
            return strcmp($bTime, $aTime);
        });

        return $result;
    }

    public function getMessages(int $conversationId, int $userId, int $limit = 50, int $offset = 0): array
    {
        $isMember = $this->db->fetchOne(
            'SELECT 1 FROM conversation_members WHERE conversation_id = $1 AND user_id = $2',
            [$conversationId, $userId]
        );
        if (!$isMember) {
            return ['error' => 'Нет доступа к этой беседе'];
        }

        $messages = $this->db->fetchAll(
            'SELECT m.*, u.display_name, u.avatar_color, u.username
             FROM messages m
             JOIN users u ON u.id = m.user_id
             WHERE m.conversation_id = $1
             ORDER BY m.created_at DESC
             LIMIT $2 OFFSET $3',
            [$conversationId, $limit, $offset]
        );

        return array_reverse($messages);
    }

    public function sendMessage(int $conversationId, int $userId, string $content): array
    {
        $content = trim($content);
        if (empty($content)) {
            return ['error' => 'Сообщение не может быть пустым'];
        }

        $isMember = $this->db->fetchOne(
            'SELECT 1 FROM conversation_members WHERE conversation_id = $1 AND user_id = $2',
            [$conversationId, $userId]
        );
        if (!$isMember) {
            return ['error' => 'Нет доступа к этой беседе'];
        }

        $this->db->query(
            'INSERT INTO messages (conversation_id, user_id, content) VALUES ($1, $2, $3)',
            [$conversationId, $userId, $content]
        );

        $messageId = (int)$this->db->getPdo()->lastInsertId('messages_id_seq');

        $message = $this->db->fetchOne(
            'SELECT m.*, u.display_name, u.avatar_color, u.username
             FROM messages m
             JOIN users u ON u.id = m.user_id
             WHERE m.id = $1',
            [$messageId]
        );

        return ['success' => true, 'message' => $message];
    }

    public function addMembersToConversation(int $conversationId, int $requesterId, array $memberIds): array
    {
        $conv = $this->db->fetchOne(
            'SELECT id, name, is_group FROM conversations WHERE id = $1',
            [$conversationId]
        );
        if (!$conv) {
            return ['error' => 'Беседа не найдена'];
        }

        $isMember = $this->db->fetchOne(
            'SELECT 1 FROM conversation_members WHERE conversation_id = $1 AND user_id = $2',
            [$conversationId, $requesterId]
        );
        if (!$isMember) {
            return ['error' => 'Нет доступа к этой беседе'];
        }

        if (!$conv['is_group']) {
            return ['error' => 'Нельзя добавлять участников в личный чат'];
        }

        if (empty($memberIds)) {
            return ['error' => 'Укажите участников для добавления'];
        }

        $added = [];
        foreach ($memberIds as $mid) {
            $mid = (int)$mid;
            $userExists = $this->db->fetchOne('SELECT id, display_name FROM users WHERE id = $1', [$mid]);
            if (!$userExists) continue;

            $alreadyMember = $this->db->fetchOne(
                'SELECT 1 FROM conversation_members WHERE conversation_id = $1 AND user_id = $2',
                [$conversationId, $mid]
            );
            if ($alreadyMember) continue;

            $this->db->query(
                'INSERT INTO conversation_members (conversation_id, user_id) VALUES ($1, $2)',
                [$conversationId, $mid]
            );
            $added[] = $userExists['display_name'];
        }

        if (!empty($added)) {
            $names = implode(', ', $added);
            $this->db->query(
                'INSERT INTO messages (conversation_id, user_id, content, message_type) VALUES ($1, $2, $3, $4)',
                [$conversationId, $requesterId, 'добавил(а) ' . $names, 'system']
            );
        }

        return ['success' => true, 'added_count' => count($added)];
    }

    public function getConversationMembers(int $conversationId, int $requesterId): array
    {
        $isMember = $this->db->fetchOne(
            'SELECT 1 FROM conversation_members WHERE conversation_id = $1 AND user_id = $2',
            [$conversationId, $requesterId]
        );
        if (!$isMember) {
            return ['error' => 'Нет доступа'];
        }

        return $this->db->fetchAll(
            'SELECT u.id, u.username, u.display_name, u.avatar_color, u.is_online
             FROM users u
             JOIN conversation_members cm ON cm.user_id = u.id
             WHERE cm.conversation_id = $1
             ORDER BY u.display_name',
            [$conversationId]
        );
    }

    public function searchUsers(string $query, int $currentUserId): array
    {
        $query = '%' . trim(strtolower($query)) . '%';
        return $this->db->fetchAll(
            'SELECT id, username, display_name, avatar_color, is_online
             FROM users
             WHERE (LOWER(username) LIKE $1 OR LOWER(display_name) LIKE $1)
             AND id != $2
             LIMIT 20',
            [$query, $currentUserId]
        );
    }

    public function getNewMessages(int $conversationId, int $afterId, int $userId): array
    {
        $isMember = $this->db->fetchOne(
            'SELECT 1 FROM conversation_members WHERE conversation_id = $1 AND user_id = $2',
            [$conversationId, $userId]
        );
        if (!$isMember) {
            return [];
        }

        return $this->db->fetchAll(
            'SELECT m.*, u.display_name, u.avatar_color, u.username
             FROM messages m
             JOIN users u ON u.id = m.user_id
             WHERE m.conversation_id = $1 AND m.id > $2
             ORDER BY m.created_at ASC',
            [$conversationId, $afterId]
        );
    }

    public function getAllNewMessages(int $userId, string $since): array
    {
        return $this->db->fetchAll(
            'SELECT m.*, u.display_name, u.avatar_color, u.username, m.conversation_id
             FROM messages m
             JOIN users u ON u.id = m.user_id
             JOIN conversation_members cm ON cm.conversation_id = m.conversation_id AND cm.user_id = $1
             WHERE m.created_at > $2
             ORDER BY m.created_at ASC',
            [$userId, $since]
        );
    }
}
