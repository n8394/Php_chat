const App = {
    user: null,
    conversations: [],
    currentConversation: null,
    messages: [],
    pollTimer: null,
    lastMessageId: 0,
    searchDebounce: null,
    groupMode: false,
    selectedGroupMembers: [],
    notificationsEnabled: false,
    notificationSound: null,
    toastQueue: [],

    async init() {
        try {
            const res = await this.api('GET', '/api/me');
            if (res.user) {
                this.user = res.user;
                this.showMessenger();
                this.initNotifications();
            } else {
                this.showAuth();
            }
        } catch {
            this.showAuth();
        }
    },

    initNotifications() {
        this.createNotificationSound();

        if ('Notification' in window) {
            if (Notification.permission === 'granted') {
                this.notificationsEnabled = true;
            } else if (Notification.permission === 'default') {
                this.showNotificationPrompt();
            }
        }

        let container = document.getElementById('toastContainer');
        if (!container) {
            container = document.createElement('div');
            container.id = 'toastContainer';
            container.className = 'toast-container';
            document.body.appendChild(container);
        }
    },

    showNotificationPrompt() {
        const existing = document.getElementById('notifPrompt');
        if (existing) existing.remove();

        const prompt = document.createElement('div');
        prompt.id = 'notifPrompt';
        prompt.className = 'notif-prompt';
        prompt.innerHTML = `
            <div class="notif-prompt-icon">&#128276;</div>
            <div class="notif-prompt-body">
                <div class="notif-prompt-title">Включить уведомления?</div>
                <div class="notif-prompt-text">Вы будете получать уведомления о новых сообщениях, даже когда вкладка не активна</div>
            </div>
            <div class="notif-prompt-actions">
                <button class="notif-prompt-btn notif-prompt-allow" id="notifAllow">Включить</button>
                <button class="notif-prompt-btn notif-prompt-dismiss" id="notifDismiss">Позже</button>
            </div>
        `;
        document.body.appendChild(prompt);
        requestAnimationFrame(() => prompt.classList.add('notif-prompt-show'));

        document.getElementById('notifAllow').addEventListener('click', () => {
            Notification.requestPermission().then(p => {
                this.notificationsEnabled = p === 'granted';
            });
            prompt.classList.remove('notif-prompt-show');
            setTimeout(() => prompt.remove(), 300);
        });

        document.getElementById('notifDismiss').addEventListener('click', () => {
            prompt.classList.remove('notif-prompt-show');
            setTimeout(() => prompt.remove(), 300);
        });
    },

    createNotificationSound() {
        try {
            const ctx = new (window.AudioContext || window.webkitAudioContext)();
            this.audioCtx = ctx;
            document.addEventListener('click', () => {
                if (ctx.state === 'suspended') ctx.resume();
            }, { once: true });
            document.addEventListener('touchstart', () => {
                if (ctx.state === 'suspended') ctx.resume();
            }, { once: true });
        } catch(e) {}
    },

    playNotificationSound() {
        try {
            if (!this.audioCtx) return;
            const ctx = this.audioCtx;
            if (ctx.state === 'suspended') return;

            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.connect(gain);
            gain.connect(ctx.destination);

            osc.type = 'sine';
            osc.frequency.setValueAtTime(880, ctx.currentTime);
            osc.frequency.setValueAtTime(1100, ctx.currentTime + 0.08);
            osc.frequency.setValueAtTime(880, ctx.currentTime + 0.16);

            gain.gain.setValueAtTime(0.15, ctx.currentTime);
            gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.3);

            osc.start(ctx.currentTime);
            osc.stop(ctx.currentTime + 0.3);
        } catch(e) {}
    },

    showNotification(msg) {
        if (msg.user_id == this.user?.id) return;
        if (msg.message_type === 'system') return;

        const isInCurrentChat = this.currentConversation &&
            this.currentConversation.id == msg.conversation_id &&
            document.hasFocus();
        if (isInCurrentChat) return;

        this.playNotificationSound();
        this.showToast(msg);

        if (this.notificationsEnabled && !document.hasFocus() && 'Notification' in window) {
            try {
                const title = msg.display_name || 'Новое сообщение';
                const body = msg.content.length > 100 ? msg.content.substring(0, 100) + '...' : msg.content;
                const n = new Notification(title, { body, tag: 'msg-' + msg.conversation_id, renotify: true });
                n.onclick = () => { window.focus(); this.openConversation(msg.conversation_id); n.close(); };
                setTimeout(() => n.close(), 5000);
            } catch(e) {}
        }
    },

    showToast(msg) {
        const container = document.getElementById('toastContainer');
        if (!container) return;

        const conv = this.conversations.find(c => c.id == msg.conversation_id);
        const convName = conv?.name || msg.display_name || '';
        const text = msg.content.length > 80 ? msg.content.substring(0, 80) + '...' : msg.content;
        const color = msg.avatar_color || '#6366f1';
        const initial = (msg.display_name || '?')[0].toUpperCase();

        const toast = document.createElement('div');
        toast.className = 'toast-notification';
        toast.innerHTML = `
            <div class="toast-avatar" style="background:${color}">${initial}</div>
            <div class="toast-body">
                <div class="toast-sender">${this.escapeHtml(conv?.is_group ? convName + ' — ' + msg.display_name : msg.display_name)}</div>
                <div class="toast-text">${this.escapeHtml(text)}</div>
            </div>
            <span class="toast-close">&times;</span>
        `;

        toast.addEventListener('click', (e) => {
            if (e.target.classList.contains('toast-close')) {
                toast.classList.add('toast-hide');
                setTimeout(() => toast.remove(), 300);
                return;
            }
            this.openConversation(msg.conversation_id);
            toast.remove();
        });

        container.appendChild(toast);
        requestAnimationFrame(() => toast.classList.add('toast-show'));

        setTimeout(() => {
            if (toast.parentNode) {
                toast.classList.add('toast-hide');
                setTimeout(() => toast.remove(), 300);
            }
        }, 4000);
    },

    async api(method, url, body = null) {
        const opts = { method, headers: {} };
        if (body) {
            opts.headers['Content-Type'] = 'application/json';
            opts.body = JSON.stringify(body);
        }
        const res = await fetch(url, opts);
        return res.json();
    },

    showAuth() {
        document.getElementById('app').innerHTML = `
            <div class="auth-container">
                <div class="auth-card">
                    <h1>Messenger</h1>
                    <p class="subtitle">Realtime общение</p>
                    <div class="error-msg" id="authError"></div>
                    <div id="loginForm">
                        <div class="form-group">
                            <label>Имя пользователя</label>
                            <input type="text" id="loginUsername" placeholder="username" autocomplete="username">
                        </div>
                        <div class="form-group">
                            <label>Пароль</label>
                            <input type="password" id="loginPassword" placeholder="••••••" autocomplete="current-password">
                        </div>
                        <button class="btn" onclick="App.login()">Войти</button>
                        <div class="auth-switch">
                            Нет аккаунта? <a onclick="App.showRegister()">Зарегистрироваться</a>
                        </div>
                    </div>
                    <div id="registerForm" class="hidden">
                        <div class="form-group">
                            <label>Имя пользователя</label>
                            <input type="text" id="regUsername" placeholder="username" autocomplete="username">
                        </div>
                        <div class="form-group">
                            <label>Отображаемое имя</label>
                            <input type="text" id="regDisplayName" placeholder="Ваше имя">
                        </div>
                        <div class="form-group">
                            <label>Пароль</label>
                            <input type="password" id="regPassword" placeholder="Минимум 6 символов" autocomplete="new-password">
                        </div>
                        <button class="btn" onclick="App.register()">Создать аккаунт</button>
                        <div class="auth-switch">
                            Уже есть аккаунт? <a onclick="App.showLogin()">Войти</a>
                        </div>
                    </div>
                </div>
            </div>
        `;

        document.querySelectorAll('.auth-card input').forEach(input => {
            input.addEventListener('keydown', e => {
                if (e.key === 'Enter') {
                    const loginForm = document.getElementById('loginForm');
                    if (!loginForm.classList.contains('hidden')) {
                        App.login();
                    } else {
                        App.register();
                    }
                }
            });
        });
    },

    showLogin() {
        document.getElementById('loginForm').classList.remove('hidden');
        document.getElementById('registerForm').classList.add('hidden');
        document.getElementById('authError').style.display = 'none';
    },

    showRegister() {
        document.getElementById('loginForm').classList.add('hidden');
        document.getElementById('registerForm').classList.remove('hidden');
        document.getElementById('authError').style.display = 'none';
    },

    showError(msg) {
        const el = document.getElementById('authError');
        el.textContent = msg;
        el.style.display = 'block';
    },

    async login() {
        const username = document.getElementById('loginUsername').value;
        const password = document.getElementById('loginPassword').value;
        const res = await this.api('POST', '/api/login', { username, password });
        if (res.error) {
            this.showError(res.error);
        } else {
            this.user = res.user;
            this.showMessenger();
        }
    },

    async register() {
        const username = document.getElementById('regUsername').value;
        const display_name = document.getElementById('regDisplayName').value;
        const password = document.getElementById('regPassword').value;
        const res = await this.api('POST', '/api/register', { username, password, display_name });
        if (res.error) {
            this.showError(res.error);
        } else {
            this.user = res.user;
            await this.api('POST', '/api/login', { username, password });
            this.showMessenger();
        }
    },

    showMessenger() {
        document.getElementById('app').innerHTML = `
            <div class="messenger">
                <div class="sidebar">
                    <div class="sidebar-header">
                        <h2>Messenger</h2>
                        <div class="sidebar-actions">
                            <button class="icon-btn" onclick="App.openNewChat()" title="Новый чат">+</button>
                            <div class="user-menu">
                                <button class="icon-btn" onclick="App.toggleUserMenu()" title="Меню">&#9776;</button>
                                <div class="user-menu-dropdown hidden" id="userMenu">
                                    <button onclick="App.logout()">Выйти</button>
                                </div>
                            </div>
                        </div>
                    </div>
                    <div class="search-box">
                        <input type="text" placeholder="Поиск..." id="searchInput" oninput="App.handleSearch(this.value)">
                    </div>
                    <div class="conversations-list" id="conversationsList"></div>
                </div>
                <div class="chat-area" id="chatArea">
                    <div class="chat-placeholder">
                        <div class="icon">&#128172;</div>
                        <p>Выберите чат или начните новый</p>
                    </div>
                </div>
            </div>
            <div class="modal-overlay hidden" id="newChatModal">
                <div class="modal">
                    <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:16px">
                        <h3 style="margin:0" id="newChatTitle">Новый чат</h3>
                        <div style="display:flex;gap:8px">
                            <button class="icon-btn" id="toggleGroupBtn" onclick="App.toggleGroupMode()" title="Групповой чат" style="font-size:14px">&#128101;</button>
                        </div>
                    </div>
                    <div id="groupNameField" class="hidden">
                        <input type="text" placeholder="Название группы..." id="groupNameInput" style="margin-bottom:8px">
                    </div>
                    <div id="selectedMembersContainer" class="hidden" style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:10px"></div>
                    <input type="text" placeholder="Поиск пользователей..." id="userSearchInput" oninput="App.searchUsers(this.value)">
                    <div class="user-search-results" id="userSearchResults"></div>
                    <div id="groupActions" class="hidden" style="margin-top:12px">
                        <button class="btn" onclick="App.createGroupChat()">Создать группу</button>
                    </div>
                    <button class="btn" style="margin-top:8px;background:var(--border)" onclick="App.closeNewChat()">Отмена</button>
                </div>
            </div>
        `;

        this.loadConversations();
        this.startPolling();
    },

    toggleUserMenu() {
        document.getElementById('userMenu').classList.toggle('hidden');
    },

    async logout() {
        await this.api('POST', '/api/logout');
        this.stopPolling();
        this.user = null;
        this.currentConversation = null;
        this.showAuth();
    },

    async loadConversations() {
        this.conversations = await this.api('GET', '/api/conversations');
        this.renderConversations();
    },

    renderConversations() {
        const list = document.getElementById('conversationsList');
        if (!list) return;

        if (!this.conversations.length) {
            list.innerHTML = `
                <div class="empty-conversations">
                    <div class="icon">&#128172;</div>
                    <p>Нет чатов</p>
                    <p style="font-size:12px;margin-top:8px">Нажмите + чтобы начать общение</p>
                </div>
            `;
            return;
        }

        list.innerHTML = this.conversations.map(conv => {
            const isActive = this.currentConversation && this.currentConversation.id === conv.id;
            const initial = conv.is_group ? '&#128101;' : (conv.name || '?')[0].toUpperCase();
            const color = conv.is_group ? '#6366f1' : (conv.other_user?.avatar_color || '#6366f1');
            const isOnline = !conv.is_group && conv.other_user?.is_online;
            const lastMsg = conv.last_message;
            const lastText = lastMsg
                ? (lastMsg.user_id == this.user.id ? 'Вы: ' : '') + this.truncate(lastMsg.content, 35)
                : 'Нет сообщений';
            const time = lastMsg ? this.formatTime(lastMsg.created_at) : '';

            return `
                <div class="conversation-item ${isActive ? 'active' : ''}" onclick="App.openConversation(${conv.id})">
                    <div class="avatar" style="background:${color}">
                        ${initial}
                        ${isOnline ? '<div class="online-dot"></div>' : ''}
                    </div>
                    <div class="conversation-info">
                        <div class="conversation-name">${this.escapeHtml(conv.name)}</div>
                        <div class="conversation-last-msg">${this.escapeHtml(lastText)}</div>
                    </div>
                    <div class="conversation-meta">
                        <div class="conversation-time">${time}</div>
                        ${conv.unread_count > 0 ? `<div class="unread-badge">${conv.unread_count}</div>` : ''}
                    </div>
                </div>
            `;
        }).join('');
    },

    async openConversation(convId) {
        const conv = this.conversations.find(c => c.id === convId);
        if (!conv) return;

        this.currentConversation = conv;
        this.messages = [];
        this.lastMessageId = 0;

        const chatArea = document.getElementById('chatArea');
        chatArea.classList.add('visible');

        const color = conv.is_group ? '#6366f1' : (conv.other_user?.avatar_color || '#6366f1');
        const initial = (conv.name || '?')[0].toUpperCase();
        const isOnline = !conv.is_group && conv.other_user?.is_online;
        const statusText = conv.is_group
            ? `${conv.members?.length || 0} участников`
            : (isOnline ? 'В сети' : 'Не в сети');

        chatArea.innerHTML = `
            <div class="chat-header">
                <button class="icon-btn" onclick="App.closeChat()" style="display:none" id="backBtn">&larr;</button>
                <div class="avatar" style="background:${color}">${conv.is_group ? '&#128101;' : initial}</div>
                <div class="chat-header-info" ${conv.is_group ? `onclick="App.showGroupMembers()" style="cursor:pointer"` : ''}>
                    <div class="chat-header-name">${this.escapeHtml(conv.name)}</div>
                    <div class="chat-header-status ${isOnline ? 'online' : ''}">${statusText}</div>
                </div>
                ${conv.is_group ? `<button class="icon-btn" onclick="App.openAddMembers()" title="Добавить участника" style="margin-left:auto;font-size:18px">&#43;</button>` : ''}
            </div>
            <div class="add-members-panel hidden" id="addMembersPanel">
                <div class="add-members-content">
                    <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:10px">
                        <h4 style="margin:0;font-size:14px">Добавить участников</h4>
                        <span onclick="App.closeAddMembers()" style="cursor:pointer;color:var(--text-muted);font-size:18px">&times;</span>
                    </div>
                    <div id="addMembersSelected" style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:8px"></div>
                    <input type="text" placeholder="Поиск..." id="addMembersSearch" oninput="App.searchUsersForAdd(this.value)" style="font-size:13px;padding:8px 12px">
                    <div id="addMembersResults" style="max-height:200px;overflow-y:auto;margin-top:8px"></div>
                    <button class="btn" onclick="App.confirmAddMembers()" style="margin-top:10px;font-size:13px;padding:8px">Добавить</button>
                </div>
            </div>
            <div class="messages-container" id="messagesContainer"></div>
            <div class="message-input-area">
                <div class="message-input-wrapper">
                    <textarea id="messageInput" placeholder="Введите сообщение..." rows="1" onkeydown="App.handleInputKey(event)"></textarea>
                    <button class="send-btn" onclick="App.sendMessage()">&#10148;</button>
                </div>
            </div>
        `;

        if (window.innerWidth <= 768) {
            document.getElementById('backBtn').style.display = 'flex';
        }

        await this.loadMessages(convId);
        this.renderConversations();

        const input = document.getElementById('messageInput');
        if (input) {
            input.focus();
            input.addEventListener('input', function () {
                this.style.height = 'auto';
                this.style.height = Math.min(this.scrollHeight, 120) + 'px';
            });
        }
    },

    closeChat() {
        const chatArea = document.getElementById('chatArea');
        chatArea.classList.remove('visible');
        this.currentConversation = null;
    },

    async loadMessages(convId) {
        const msgs = await this.api('GET', `/api/messages/${convId}`);
        if (Array.isArray(msgs)) {
            this.messages = msgs;
            if (msgs.length > 0) {
                this.lastMessageId = msgs[msgs.length - 1].id;
            }
            this.renderMessages();
        }
    },

    renderMessages() {
        const container = document.getElementById('messagesContainer');
        if (!container) return;

        let html = '';
        let lastDate = '';

        this.messages.forEach(msg => {
            const msgDate = new Date(msg.created_at).toLocaleDateString('ru-RU');
            if (msgDate !== lastDate) {
                lastDate = msgDate;
                html += `<div class="date-separator"><span>${msgDate}</span></div>`;
            }

            const isOwn = msg.user_id == this.user.id;
            const initial = (msg.display_name || '?')[0].toUpperCase();
            const time = this.formatTime(msg.created_at);

            html += `
                <div class="message ${isOwn ? 'own' : 'other'}">
                    <div class="avatar" style="background:${msg.avatar_color || '#6366f1'}">${initial}</div>
                    <div class="message-bubble">
                        ${!isOwn ? `<div class="message-sender">${this.escapeHtml(msg.display_name)}</div>` : ''}
                        <div>${this.formatMessageContent(msg.content)}</div>
                        <div class="message-time">${time}</div>
                    </div>
                </div>
            `;
        });

        container.innerHTML = html;
        container.scrollTop = container.scrollHeight;
    },

    formatMessageContent(text) {
        text = this.escapeHtml(text);
        text = text.replace(/(https?:\/\/[^\s]+)/g, '<a href="$1" target="_blank" style="color:var(--accent-hover)">$1</a>');
        text = text.replace(/\n/g, '<br>');
        return text;
    },

    handleInputKey(event) {
        if (event.key === 'Enter' && !event.shiftKey) {
            event.preventDefault();
            this.sendMessage();
        }
    },

    async sendMessage() {
        const input = document.getElementById('messageInput');
        if (!input) return;

        const content = input.value.trim();
        if (!content || !this.currentConversation) return;

        input.value = '';
        input.style.height = 'auto';

        const res = await this.api('POST', '/api/messages/send', {
            conversation_id: this.currentConversation.id,
            content
        });

        if (res.message) {
            this.messages.push(res.message);
            this.lastMessageId = res.message.id;
            this.renderMessages();
            this.loadConversations();
        }
    },

    startPolling() {
        this.stopPolling();
        this.poll();
    },

    stopPolling() {
        if (this.pollTimer) {
            clearTimeout(this.pollTimer);
            this.pollTimer = null;
        }
    },

    async poll() {
        try {
            let url = '/api/poll?since=' + encodeURIComponent(new Date(Date.now() - 3000).toISOString().replace('T', ' ').substring(0, 19));
            if (this.currentConversation && this.lastMessageId) {
                url += `&conversation_id=${this.currentConversation.id}&after_id=${this.lastMessageId}`;
            }

            const res = await this.api('GET', url);

            if (res.messages && res.messages.length > 0) {
                res.messages.forEach(m => this.showNotification(m));

                if (this.currentConversation) {
                    const newMsgs = res.messages.filter(m =>
                        m.conversation_id == this.currentConversation.id &&
                        !this.messages.some(existing => existing.id == m.id)
                    );
                    if (newMsgs.length > 0) {
                        this.messages.push(...newMsgs);
                        this.lastMessageId = newMsgs[newMsgs.length - 1].id;
                        this.renderMessages();
                    }
                }
                this.loadConversations();
            }
        } catch (e) {
            console.error('Poll error:', e);
        }

        this.pollTimer = setTimeout(() => this.poll(), 1500);
    },

    openNewChat() {
        this.groupMode = false;
        this.selectedGroupMembers = [];
        document.getElementById('newChatModal').classList.remove('hidden');
        document.getElementById('userSearchInput').value = '';
        document.getElementById('userSearchResults').innerHTML = '';
        document.getElementById('groupNameField').classList.add('hidden');
        document.getElementById('groupActions').classList.add('hidden');
        document.getElementById('selectedMembersContainer').classList.add('hidden');
        document.getElementById('selectedMembersContainer').innerHTML = '';
        document.getElementById('newChatTitle').textContent = 'Новый чат';
        document.getElementById('toggleGroupBtn').style.background = 'transparent';
        setTimeout(() => document.getElementById('userSearchInput').focus(), 100);
    },

    closeNewChat() {
        document.getElementById('newChatModal').classList.add('hidden');
        this.groupMode = false;
        this.selectedGroupMembers = [];
    },

    toggleGroupMode() {
        this.groupMode = !this.groupMode;
        this.selectedGroupMembers = [];
        const btn = document.getElementById('toggleGroupBtn');
        if (this.groupMode) {
            document.getElementById('groupNameField').classList.remove('hidden');
            document.getElementById('groupActions').classList.remove('hidden');
            document.getElementById('selectedMembersContainer').classList.remove('hidden');
            document.getElementById('newChatTitle').textContent = 'Новая группа';
            btn.style.background = 'var(--accent)';
            btn.style.borderColor = 'var(--accent)';
        } else {
            document.getElementById('groupNameField').classList.add('hidden');
            document.getElementById('groupActions').classList.add('hidden');
            document.getElementById('selectedMembersContainer').classList.add('hidden');
            document.getElementById('selectedMembersContainer').innerHTML = '';
            document.getElementById('newChatTitle').textContent = 'Новый чат';
            btn.style.background = 'transparent';
            btn.style.borderColor = '';
        }
        document.getElementById('userSearchResults').innerHTML = '';
        document.getElementById('userSearchInput').value = '';
    },

    renderSelectedMembers() {
        const container = document.getElementById('selectedMembersContainer');
        if (!this.selectedGroupMembers.length) {
            container.innerHTML = '';
            container.classList.add('hidden');
            return;
        }
        container.classList.remove('hidden');
        container.innerHTML = this.selectedGroupMembers.map(u => `
            <div style="display:flex;align-items:center;gap:4px;background:var(--bg-tertiary);padding:4px 10px 4px 6px;border-radius:8px;font-size:13px">
                <div class="avatar" style="background:${u.avatar_color || '#6366f1'};width:22px;height:22px;font-size:10px;border-radius:6px">
                    ${(u.display_name || u.username)[0].toUpperCase()}
                </div>
                ${this.escapeHtml(u.display_name)}
                <span onclick="App.removeGroupMember(${u.id})" style="cursor:pointer;margin-left:4px;color:var(--text-muted)">&times;</span>
            </div>
        `).join('');
    },

    addGroupMember(user) {
        if (this.selectedGroupMembers.some(m => m.id === user.id)) return;
        this.selectedGroupMembers.push(user);
        this.renderSelectedMembers();
    },

    removeGroupMember(userId) {
        this.selectedGroupMembers = this.selectedGroupMembers.filter(m => m.id !== userId);
        this.renderSelectedMembers();
    },

    async createGroupChat() {
        const name = document.getElementById('groupNameInput').value.trim();
        if (!name) { alert('Укажите название группы'); return; }
        if (!this.selectedGroupMembers.length) { alert('Добавьте хотя бы одного участника'); return; }

        const memberIds = this.selectedGroupMembers.map(m => m.id);
        const res = await this.api('POST', '/api/conversations/group', { name, member_ids: memberIds });
        if (res.error) {
            alert(res.error);
        } else if (res.conversation_id) {
            this.closeNewChat();
            await this.loadConversations();
            this.openConversation(res.conversation_id);
        }
    },

    async searchUsers(query) {
        clearTimeout(this.searchDebounce);
        if (query.length < 2) {
            document.getElementById('userSearchResults').innerHTML = '';
            return;
        }
        this.searchDebounce = setTimeout(async () => {
            const users = await this.api('GET', `/api/users/search?q=${encodeURIComponent(query)}`);
            const container = document.getElementById('userSearchResults');
            if (!Array.isArray(users)) {
                container.innerHTML = '';
                return;
            }
            container.innerHTML = users.map(u => {
                const isSelected = this.selectedGroupMembers.some(m => m.id === u.id);
                const action = this.groupMode
                    ? `App.addGroupMember(${JSON.stringify(u).replace(/"/g, '&quot;')})`
                    : `App.startChat(${u.id})`;
                return `
                    <div class="user-result-item ${isSelected ? 'selected' : ''}" onclick="${action}" style="${isSelected ? 'opacity:0.5' : ''}">
                        <div class="avatar" style="background:${u.avatar_color || '#6366f1'}">
                            ${(u.display_name || u.username)[0].toUpperCase()}
                            ${u.is_online ? '<div class="online-dot"></div>' : ''}
                        </div>
                        <div style="flex:1">
                            <div class="user-result-name">${this.escapeHtml(u.display_name)}</div>
                            <div class="user-result-username">@${this.escapeHtml(u.username)}</div>
                        </div>
                        ${this.groupMode ? (isSelected ? '<span style="color:var(--success)">&#10003;</span>' : '<span style="color:var(--text-muted)">+</span>') : ''}
                    </div>
                `;
            }).join('');
        }, 300);
    },

    async startChat(userId) {
        const res = await this.api('POST', '/api/conversations/direct', { user_id: userId });
        if (res.conversation_id) {
            this.closeNewChat();
            await this.loadConversations();
            this.openConversation(res.conversation_id);
        }
    },

    addMembersToAdd: [],

    openAddMembers() {
        this.addMembersToAdd = [];
        const panel = document.getElementById('addMembersPanel');
        if (panel) {
            panel.querySelector('.add-members-content').innerHTML = `
                <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:10px">
                    <h4 style="margin:0;font-size:14px">Добавить участников</h4>
                    <span onclick="App.closeAddMembers()" style="cursor:pointer;color:var(--text-muted);font-size:18px">&times;</span>
                </div>
                <div id="addMembersSelected" style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:8px"></div>
                <input type="text" placeholder="Поиск..." id="addMembersSearch" oninput="App.searchUsersForAdd(this.value)" style="font-size:13px;padding:8px 12px">
                <div id="addMembersResults" style="max-height:200px;overflow-y:auto;margin-top:8px"></div>
                <button class="btn" onclick="App.confirmAddMembers()" style="margin-top:10px;font-size:13px;padding:8px">Добавить</button>
            `;
            panel.classList.remove('hidden');
            setTimeout(() => document.getElementById('addMembersSearch').focus(), 100);
        }
    },

    closeAddMembers() {
        const panel = document.getElementById('addMembersPanel');
        if (panel) panel.classList.add('hidden');
        this.addMembersToAdd = [];
    },

    addMemberToAdd(user) {
        if (this.addMembersToAdd.some(m => m.id === user.id)) return;
        this.addMembersToAdd.push(user);
        this.renderAddMembersSelected();
    },

    removeMemberToAdd(userId) {
        this.addMembersToAdd = this.addMembersToAdd.filter(m => m.id !== userId);
        this.renderAddMembersSelected();
    },

    renderAddMembersSelected() {
        const container = document.getElementById('addMembersSelected');
        if (!container) return;
        container.innerHTML = this.addMembersToAdd.map(u => `
            <div style="display:flex;align-items:center;gap:4px;background:var(--bg-tertiary);padding:4px 10px 4px 6px;border-radius:8px;font-size:13px">
                <div class="avatar" style="background:${u.avatar_color || '#6366f1'};width:22px;height:22px;font-size:10px;border-radius:6px">
                    ${(u.display_name || u.username)[0].toUpperCase()}
                </div>
                ${this.escapeHtml(u.display_name)}
                <span onclick="App.removeMemberToAdd(${u.id})" style="cursor:pointer;margin-left:4px;color:var(--text-muted)">&times;</span>
            </div>
        `).join('');
    },

    async searchUsersForAdd(query) {
        clearTimeout(this.addSearchDebounce);
        if (query.length < 2) {
            document.getElementById('addMembersResults').innerHTML = '';
            return;
        }
        this.addSearchDebounce = setTimeout(async () => {
            const users = await this.api('GET', `/api/users/search?q=${encodeURIComponent(query)}`);
            const container = document.getElementById('addMembersResults');
            if (!Array.isArray(users) || !container) return;

            const existingIds = (this.currentConversation?.members || []).map(m => m.id);

            container.innerHTML = users.map(u => {
                const alreadyInGroup = existingIds.includes(u.id);
                const isSelected = this.addMembersToAdd.some(m => m.id === u.id);
                if (alreadyInGroup) return '';
                return `
                    <div class="user-result-item ${isSelected ? 'selected' : ''}" onclick="App.addMemberToAdd(${JSON.stringify(u).replace(/"/g, '&quot;')})" style="${isSelected ? 'opacity:0.5' : ''}">
                        <div class="avatar" style="background:${u.avatar_color || '#6366f1'}">
                            ${(u.display_name || u.username)[0].toUpperCase()}
                            ${u.is_online ? '<div class="online-dot"></div>' : ''}
                        </div>
                        <div style="flex:1">
                            <div class="user-result-name">${this.escapeHtml(u.display_name)}</div>
                            <div class="user-result-username">@${this.escapeHtml(u.username)}</div>
                        </div>
                        ${isSelected ? '<span style="color:var(--success)">&#10003;</span>' : '<span style="color:var(--text-muted)">+</span>'}
                    </div>
                `;
            }).join('');
        }, 300);
    },

    async confirmAddMembers() {
        if (!this.addMembersToAdd.length || !this.currentConversation) return;
        const memberIds = this.addMembersToAdd.map(m => m.id);
        const res = await this.api('POST', '/api/conversations/members', {
            conversation_id: this.currentConversation.id,
            member_ids: memberIds
        });
        if (res.error) {
            alert(res.error);
        } else {
            this.closeAddMembers();
            await this.loadConversations();
            this.openConversation(this.currentConversation.id);
        }
    },

    async showGroupMembers() {
        if (!this.currentConversation || !this.currentConversation.is_group) return;
        const members = await this.api('GET', `/api/conversations/members/${this.currentConversation.id}`);
        if (!Array.isArray(members)) return;

        const panel = document.getElementById('addMembersPanel');
        if (panel) {
            panel.classList.remove('hidden');
            panel.querySelector('.add-members-content').innerHTML = `
                <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:12px">
                    <h4 style="margin:0;font-size:14px">Участники (${members.length})</h4>
                    <span onclick="App.closeAddMembers()" style="cursor:pointer;color:var(--text-muted);font-size:18px">&times;</span>
                </div>
                <div style="max-height:300px;overflow-y:auto">
                    ${members.map(m => `
                        <div class="user-result-item" style="padding:8px 0">
                            <div class="avatar" style="background:${m.avatar_color || '#6366f1'}">
                                ${(m.display_name || m.username)[0].toUpperCase()}
                                ${m.is_online ? '<div class="online-dot"></div>' : ''}
                            </div>
                            <div>
                                <div class="user-result-name">${this.escapeHtml(m.display_name)}</div>
                                <div class="user-result-username">@${this.escapeHtml(m.username)}</div>
                            </div>
                        </div>
                    `).join('')}
                </div>
                <button class="btn" onclick="App.openAddMembers()" style="margin-top:12px;font-size:13px;padding:8px">Добавить участников</button>
            `;
        }
    },

    handleSearch(query) {
        const items = document.querySelectorAll('.conversation-item');
        const q = query.toLowerCase();
        items.forEach(item => {
            const name = item.querySelector('.conversation-name').textContent.toLowerCase();
            item.style.display = name.includes(q) ? 'flex' : 'none';
        });
    },

    escapeHtml(text) {
        const div = document.createElement('div');
        div.textContent = text || '';
        return div.innerHTML;
    },

    truncate(text, max) {
        if (!text) return '';
        return text.length > max ? text.substring(0, max) + '...' : text;
    },

    formatTime(dateStr) {
        if (!dateStr) return '';
        const date = new Date(dateStr + (dateStr.includes('Z') ? '' : 'Z'));
        const now = new Date();
        const diff = now - date;

        if (diff < 60000) return 'сейчас';
        if (diff < 3600000) return Math.floor(diff / 60000) + ' мин';
        if (diff < 86400000) return date.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });

        return date.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' });
    }
};

document.addEventListener('DOMContentLoaded', () => App.init());
