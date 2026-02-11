# Messenger - Realtime Chat Application

## Overview
A high-performance realtime messenger with PHP backend and web interface.

## Architecture
- **Backend**: PHP 8.4 with built-in server
- **Database**: PostgreSQL (Replit built-in)
- **Real-time**: Long polling (1.5s interval) for message updates
- **Auth**: Session-based authentication with bcrypt password hashing
- **Frontend**: Vanilla JS SPA with dark theme

## Project Structure
```
server.php          - Entry point (PHP built-in server router)
src/
  Database.php      - PDO database singleton
  Auth.php          - User registration/login/logout
  Messenger.php     - Conversations and messages logic
  Router.php        - HTTP router + SSE + static file serving
public/
  index.html        - Main HTML page
  css/style.css     - Styles (dark theme)
  js/app.js         - Frontend SPA logic
```

## API Endpoints
- POST /api/register - Register new user
- POST /api/login - Login
- POST /api/logout - Logout
- GET /api/me - Current user info
- GET /api/conversations - User's conversations
- GET /api/messages/{convId} - Messages in conversation
- POST /api/messages/send - Send message
- GET /api/users/search?q= - Search users
- POST /api/conversations/direct - Create/get direct conversation
- POST /api/conversations/group - Create group conversation
- POST /api/conversations/members - Add members to existing group chat
- GET /api/conversations/members/{convId} - Get conversation members list
- GET /api/poll - Long polling for new messages

## Database Tables
- users - User accounts
- conversations - Chat conversations
- conversation_members - Many-to-many users/conversations
- messages - Chat messages

## Running
```
php -S 0.0.0.0:5000 server.php
```
