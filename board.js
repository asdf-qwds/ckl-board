/*
 * 留言板 · Supabase 云端版
 * 登录由 Supabase Auth 服务端校验，留言读写走 PostgREST（RLS 限制为登录用户）
 */
(function () {
    'use strict';

    var 配置 = window.留言板云端配置 || {};
    ['项目地址', '匿名Key', '登录邮箱'].forEach(function (键) {
        if (typeof 配置[键] === 'string') 配置[键] = 配置[键].trim();
    });
    var 会话键名 = '留言板云端会话';
    var 昵称键名 = '留言板昵称';
    var 我的留言键名 = '留言板我的留言';
    var 表地址 = '/rest/v1/messages';

    var 留言 = [];
    var 正在编辑的编号 = null;
    var 定时器 = null;
    var 会话 = null;

    function 取元素(编号) { return document.getElementById(编号); }

    function 配置完整() {
        return 配置.项目地址 && 配置.项目地址.indexOf('你的') < 0 &&
            配置.匿名Key && 配置.匿名Key.indexOf('你的') < 0 &&
            配置.登录邮箱 && 配置.登录邮箱.indexOf('example.com') < 0;
    }

    function 地址(路径) {
        return String(配置.项目地址).replace(/\/+$/, '') + 路径;
    }

    function 读取会话() {
        try {
            var 原文 = localStorage.getItem(会话键名);
            if (!原文) return null;
            var 数据 = JSON.parse(原文);
            if (!数据 || !数据.令牌 || !数据.刷新令牌) return null;
            return 数据;
        } catch (错误) {
            return null;
        }
    }

    function 保存会话() {
        localStorage.setItem(会话键名, JSON.stringify(会话));
    }

    function 清除会话() {
        会话 = null;
        localStorage.removeItem(会话键名);
    }

    /* ---------- 昵称记忆 ---------- */

    function 读取昵称() {
        try { return localStorage.getItem(昵称键名) || ''; } catch (错误) { return ''; }
    }

    function 保存昵称(名字) {
        try { localStorage.setItem(昵称键名, 名字); } catch (错误) { /* 忽略 */ }
    }

    function 读取我的编号() {
        try {
            var 原文 = localStorage.getItem(我的留言键名);
            var 列表 = 原文 ? JSON.parse(原文) : [];
            return Array.isArray(列表) ? 列表 : [];
        } catch (错误) {
            return [];
        }
    }

    function 记录我的编号(编号) {
        if (!编号) return;
        var 列表 = 读取我的编号();
        if (列表.indexOf(编号) < 0) 列表.push(编号);
        try { localStorage.setItem(我的留言键名, JSON.stringify(列表.slice(-300))); } catch (错误) { /* 忽略 */ }
    }

    function 解析错误(文本, 状态码) {
        try {
            var 数据 = JSON.parse(文本);
            var 说明 = 数据.msg || 数据.error_description || 数据.message || 数据.error || '';
            var 代码 = 数据.error_code || 数据.code || '';
            if (/invalid login credentials|invalid_credentials/i.test(说明 + ' ' + 代码)) {
                return '登录失败：邮箱或密码不对。请确认 配置/云端配置.js 里的“登录邮箱”就是 Authentication → Users 里创建的那个，密码是给那个用户设置的密码（不是 Supabase 账号密码）。';
            }
            if (/email not confirmed/i.test(说明 + ' ' + 代码)) {
                return '登录失败：该邮箱还没确认。请在 Authentication → Users 里给这个用户点 Confirm，或删掉重建并勾选 Auto Confirm User。';
            }
            if (/email logins are disabled|email_provider_disabled/i.test(说明 + ' ' + 代码)) {
                return '登录失败：项目禁用了邮箱登录。请到 Authentication → Providers 里启用 Email。';
            }
            if (/invalid api key|no api key/i.test(说明 + ' ' + 代码)) {
                return '登录失败：匿名Key 不对。请重新复制 Project Settings → API Keys 里的 anon / publishable key。';
            }
            if (说明) return '请求失败（HTTP ' + 状态码 + '）：' + 说明;
        } catch (错误) { /* 忽略非 JSON 响应 */ }
        var 摘要 = String(文本 || '').replace(/<[^>]+>/g, ' ').trim().slice(0, 160);
        return '请求失败（HTTP ' + 状态码 + '）' + (摘要 ? '：' + 摘要 : '，服务端没有返回原因。');
    }

    /* ---------- 登录 / 刷新 ---------- */

    async function 登录请求(密码) {
        var 响应 = await fetch(地址('/auth/v1/token?grant_type=password'), {
            method: 'POST',
            headers: {
                'apikey': 配置.匿名Key,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({ email: 配置.登录邮箱, password: 密码 })
        });
        var 文本 = await 响应.text();
        if (!响应.ok) throw new Error(解析错误(文本, 响应.status));
        return JSON.parse(文本);
    }

    async function 刷新会话(强制) {
        if (!会话 || !会话.刷新令牌) throw new Error('登录已过期，请重新登录。');
        if (!强制 && 会话.到期时间 - Date.now() > 60000) return;

        var 响应 = await fetch(地址('/auth/v1/token?grant_type=refresh_token'), {
            method: 'POST',
            headers: {
                'apikey': 配置.匿名Key,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({ refresh_token: 会话.刷新令牌 })
        });
        var 文本 = await 响应.text();
        if (!响应.ok) {
            清除会话();
            throw new Error('登录已过期，请重新登录。');
        }
        var 数据 = JSON.parse(文本);
        会话 = {
            令牌: 数据.access_token,
            刷新令牌: 数据.refresh_token,
            到期时间: Date.now() + (Number(数据.expires_in) || 3600) * 1000
        };
        保存会话();
    }

    async function 云端请求(路径, 选项) {
        if (!会话) throw new Error('未登录。');
        await 刷新会话(false);

        async function 发起() {
            var 头 = {
                'apikey': 配置.匿名Key,
                'Authorization': 'Bearer ' + 会话.令牌
            };
            if (选项 && 选项.body) 头['Content-Type'] = 'application/json';
            return fetch(地址(路径), {
                method: (选项 && 选项.method) || 'GET',
                headers: Object.assign(头, (选项 && 选项.headers) || {}),
                body: 选项 && 选项.body
            });
        }

        var 响应 = await 发起();
        if (响应.status === 401) {
            await 刷新会话(true);
            响应 = await 发起();
        }
        var 文本 = await 响应.text();
        if (!响应.ok) throw new Error(解析错误(文本, 响应.status));
        return 文本 ? JSON.parse(文本) : null;
    }

    /* ---------- 登录界面 ---------- */

    function 显示登录页() {
        取元素('留言页').style.display = 'none';
        取元素('登录页').style.display = 'flex';
    }

    function 显示留言页() {
        取元素('登录页').style.display = 'none';
        取元素('留言页').style.display = 'block';
        刷新列表();
        clearInterval(定时器);
        定时器 = setInterval(刷新列表, 4000);
    }

    async function 登录() {
        var 密码 = 取元素('密码输入框').value;
        if (!密码) {
            取元素('登录提示').textContent = '请输入密码。';
            return;
        }
        if (!配置完整()) {
            取元素('登录提示').textContent = '请先在 配置/云端配置.js 填写项目地址、匿名Key 和登录邮箱。';
            return;
        }
        var 按钮 = 取元素('登录按钮');
        按钮.disabled = true;
        按钮.textContent = '校验中…';
        取元素('登录提示').textContent = '';
        try {
            var 数据 = await 登录请求(密码);
            会话 = {
                令牌: 数据.access_token,
                刷新令牌: 数据.refresh_token,
                到期时间: Date.now() + (Number(数据.expires_in) || 3600) * 1000
            };
            保存会话();
            取元素('密码输入框').value = '';
            显示留言页();
        } catch (错误) {
            取元素('登录提示').textContent = 错误.message;
        } finally {
            按钮.disabled = false;
            按钮.textContent = '登录';
        }
    }

    /* ---------- 留言 ---------- */

    function 格式化时间(时间串) {
        var 时间 = new Date(时间串);
        if (isNaN(时间)) return '';
        function 补零(数) { return String(数).padStart(2, '0'); }
        return 时间.getFullYear() + '-' + 补零(时间.getMonth() + 1) + '-' + 补零(时间.getDate()) +
            ' ' + 补零(时间.getHours()) + ':' + 补零(时间.getMinutes());
    }

    function 渲染列表() {
        var 容器 = 取元素('留言列表');
        取元素('留言总数').textContent = 留言.length ? '（' + 留言.length + ' 条）' : '';
        if (!留言.length) {
            容器.innerHTML = '<div class="卡片 空状态">还没有留言，发送第一条吧。</div>';
            return;
        }
        容器.innerHTML = '';
        留言.forEach(function (一条) {
            var 条目 = document.createElement('article');
            条目.className = '留言条目';

            var 头部 = document.createElement('div');
            头部.className = '条目头部';

            var 作者区 = document.createElement('div');
            作者区.className = '作者区';

            var 头像 = document.createElement('div');
            头像.className = '头像';
            头像.textContent = (一条.nick || '匿').slice(0, 1).toUpperCase();

            var 昵称 = document.createElement('div');
            昵称.className = '昵称';
            昵称.textContent = 一条.nick;

            作者区.appendChild(头像);
            作者区.appendChild(昵称);

            var 时间 = document.createElement('div');
            时间.className = '时间';
            时间.textContent = 格式化时间(一条.created_at) +
                (一条.updated_at && 一条.updated_at !== 一条.created_at ? ' · 已编辑' : '');

            头部.appendChild(作者区);
            头部.appendChild(时间);

            var 内容 = document.createElement('p');
            内容.className = '内容';
            内容.textContent = 一条.content;

            var 操作区 = document.createElement('div');
            操作区.className = '操作区';

            var 编辑按钮 = document.createElement('button');
            编辑按钮.className = '按钮 次要 小按钮';
            编辑按钮.textContent = '编辑';
            编辑按钮.onclick = function () { 打开编辑(一条); };

            var 删除按钮 = document.createElement('button');
            删除按钮.className = '按钮 危险 小按钮';
            删除按钮.textContent = '删除';
            删除按钮.onclick = function () { 删除留言(一条); };

            操作区.appendChild(编辑按钮);
            操作区.appendChild(删除按钮);

            条目.appendChild(头部);
            条目.appendChild(内容);
            条目.appendChild(操作区);
            容器.appendChild(条目);
        });
    }

    async function 刷新列表() {
        try {
            留言 = await 云端请求(表地址 + '?select=id,nick,content,created_at,updated_at&order=created_at.desc') || [];
            if (!正在编辑的编号) 渲染列表();
            取元素('状态点').classList.remove('断开');
            取元素('状态文字').textContent = '已连接';
        } catch (错误) {
            if (/登录已过期|未登录/.test(错误.message)) {
                clearInterval(定时器);
                清除会话();
                显示登录页();
                return;
            }
            取元素('状态点').classList.add('断开');
            取元素('状态文字').textContent = '连接中断，重试中';
        }
    }

    async function 发送留言() {
        var 昵称 = 取元素('昵称输入框').value.trim();
        var 内容 = 取元素('内容输入框').value.trim();
        if (!昵称) { alert('请填写昵称。'); 取元素('昵称输入框').focus(); return; }
        if (!内容) { alert('请填写要发送的信息。'); 取元素('内容输入框').focus(); return; }

        var 按钮 = 取元素('发送按钮');
        按钮.disabled = true;
        try {
            var 结果 = await 云端请求(表地址, {
                method: 'POST',
                headers: { 'Prefer': 'return=representation' },
                body: JSON.stringify({ nick: 昵称, content: 内容 })
            });
            if (结果 && 结果[0] && 结果[0].id) 记录我的编号(结果[0].id);
            保存昵称(昵称);
            取元素('内容输入框').value = '';
            取元素('字数').textContent = '0';
            await 刷新列表();
        } catch (错误) {
            alert(错误.message);
        } finally {
            按钮.disabled = false;
        }
    }

    function 打开编辑(一条) {
        正在编辑的编号 = 一条.id;
        取元素('编辑昵称').value = 一条.nick;
        取元素('编辑内容').value = 一条.content;
        取元素('编辑遮罩').classList.add('显示');
        取元素('编辑内容').focus();
    }

    function 关闭编辑() {
        正在编辑的编号 = null;
        取元素('编辑遮罩').classList.remove('显示');
    }

    async function 保存编辑() {
        var 昵称 = 取元素('编辑昵称').value.trim();
        var 内容 = 取元素('编辑内容').value.trim();
        if (!昵称 || !内容) { alert('昵称和内容都不能为空。'); return; }

        var 按钮 = 取元素('保存编辑');
        按钮.disabled = true;
        try {
            await 云端请求(表地址 + '?id=eq.' + encodeURIComponent(正在编辑的编号), {
                method: 'PATCH',
                headers: { 'Prefer': 'return=representation' },
                body: JSON.stringify({ nick: 昵称, content: 内容, updated_at: new Date().toISOString() })
            });
            关闭编辑();
            await 刷新列表();
        } catch (错误) {
            alert(错误.message);
        } finally {
            按钮.disabled = false;
        }
    }

    async function 删除留言(一条) {
        if (!confirm('确定删除这条留言吗？删除后无法恢复。')) return;
        try {
            await 云端请求(表地址 + '?id=eq.' + encodeURIComponent(一条.id), { method: 'DELETE' });
            await 刷新列表();
        } catch (错误) {
            alert(错误.message);
        }
    }

    /* ---------- 昵称改名 ---------- */

    function 打开改名() {
        取元素('改名输入').value = 取元素('昵称输入框').value || 读取昵称();
        取元素('改名提示').textContent = '改名后，你在本设备发过的留言会一起改成新昵称。';
        取元素('改名遮罩').classList.add('显示');
        取元素('改名输入').focus();
    }

    function 关闭改名() {
        取元素('改名遮罩').classList.remove('显示');
    }

    async function 保存改名() {
        var 名字 = 取元素('改名输入').value.trim();
        if (!名字) {
            取元素('改名提示').textContent = '昵称不能为空。';
            return;
        }

        var 旧名 = (取元素('昵称输入框').value || 读取昵称() || '').trim();
        var 按钮 = 取元素('保存改名');
        按钮.disabled = true;
        var 编号列表 = 读取我的编号();
        取元素('改名提示').textContent = '正在同步旧留言…';
        try {
            for (var i = 0; i < 编号列表.length; i++) {
                try {
                    await 云端请求(表地址 + '?id=eq.' + encodeURIComponent(编号列表[i]), {
                        method: 'PATCH',
                        headers: { 'Prefer': 'return=minimal' },
                        body: JSON.stringify({ nick: 名字, updated_at: new Date().toISOString() })
                    });
                } catch (错误) { /* 单条失败不影响其它 */ }
            }

            /* 本设备没记过编号的旧留言：按旧昵称一起改（同一个昵称视为同一个人） */
            if (旧名 && 旧名 !== 名字) {
                try {
                    await 云端请求(表地址 + '?nick=eq.' + encodeURIComponent(旧名), {
                        method: 'PATCH',
                        headers: { 'Prefer': 'return=minimal' },
                        body: JSON.stringify({ nick: 名字, updated_at: new Date().toISOString() })
                    });
                } catch (错误) { /* 忽略 */ }
            }

            保存昵称(名字);
            取元素('昵称输入框').value = 名字;
            关闭改名();
            await 刷新列表();
        } catch (错误) {
            取元素('改名提示').textContent = 错误.message;
        } finally {
            按钮.disabled = false;
        }
    }

    async function 退出登录() {
        try {
            if (会话) {
                await fetch(地址('/auth/v1/logout'), {
                    method: 'POST',
                    headers: { 'apikey': 配置.匿名Key, 'Authorization': 'Bearer ' + 会话.令牌 }
                });
            }
        } catch (错误) { /* 忽略退出接口异常 */ }
        clearInterval(定时器);
        清除会话();
        留言 = [];
        渲染列表();
        显示登录页();
    }

    /* ---------- 启动 ---------- */

    async function 恢复登录() {
        会话 = 读取会话();
        if (!会话) { 显示登录页(); return; }
        try {
            await 刷新会话(false);
            显示留言页();
        } catch (错误) {
            显示登录页();
        }
    }

    function 初始化() {
        if (配置.站点名称) {
            document.title = 配置.站点名称;
            取元素('登录标题').textContent = 配置.站点名称;
            取元素('页面标题').textContent = 配置.站点名称;
        }

        取元素('登录按钮').onclick = 登录;
        取元素('密码输入框').addEventListener('keydown', function (事件) {
            if (事件.key === 'Enter') 登录();
        });
        取元素('发送按钮').onclick = 发送留言;
        取元素('刷新按钮').onclick = 刷新列表;
        取元素('退出按钮').onclick = 退出登录;
        取元素('改名按钮').onclick = 打开改名;
        取元素('取消改名').onclick = 关闭改名;
        取元素('保存改名').onclick = 保存改名;
        取元素('改名输入').addEventListener('keydown', function (事件) {
            if (事件.key === 'Enter') 保存改名();
        });
        取元素('改名遮罩').addEventListener('click', function (事件) {
            if (事件.target === 取元素('改名遮罩')) 关闭改名();
        });
        取元素('昵称输入框').value = 读取昵称();
        取元素('取消编辑').onclick = 关闭编辑;
        取元素('保存编辑').onclick = 保存编辑;
        取元素('内容输入框').addEventListener('input', function (事件) {
            取元素('字数').textContent = 事件.target.value.length;
        });
        取元素('编辑遮罩').addEventListener('click', function (事件) {
            if (事件.target === 取元素('编辑遮罩')) 关闭编辑();
        });

        if (!配置完整()) {
            取元素('登录提示').textContent = '尚未配置 Supabase，请按「使用说明.txt」填写 配置/云端配置.js。';
        }

        恢复登录();
    }

    初始化();
})();
