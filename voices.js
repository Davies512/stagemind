// Real AI voices for Scene Partner. Falls back to the phone voice if anything fails.
(function () {
    const P = StageMind.scenePartner;
    const phoneSpeak = P.speak, begin = P.beginSession, end = P.endSession, listen = P.startListening;
    const player = new Audio();
    const SILENCE = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQAAAAA=';
    let cache = {}, styles = {}, blocked = false, run = 0;

    async function fetchVoice(text) {
        const headers = { 'Content-Type': 'application/json' };
        const { data } = await supabaseClient.auth.getSession();
        if (data && data.session) headers.Authorization = 'Bearer ' + data.session.access_token;
        const r = await fetch('/api/tts', {
            method: 'POST', headers,
            body: JSON.stringify({ text, gender: P.partnerGender, style: styles[text] })
        });
        if (!r.ok) { if (r.status === 429 || r.status === 403) blocked = true; throw new Error('voice ' + r.status); }
        const out = await r.json();
        return 'data:' + out.mime + ';base64,' + out.audio;
    }

    function getVoice(text) {
        if (!cache[text]) cache[text] = blocked ? Promise.reject(new Error('limit')) : fetchVoice(text);
        cache[text].catch(function () {});
        return cache[text];
    }

    // Ask the AI how each line should sound, then make the audio ahead of time
    async function prepare(id, stylesReady) {
        const you = P.yourCharacter.toUpperCase(), groups = [];
        let last = false;
        P.lines.forEach(function (l) {
            if (l.name === you) { last = false; return; }
            if (last) groups[groups.length - 1] += ' ' + l.text; else groups.push(l.text);
            last = true;
        });
        try {
            const reply = await callAI('For each numbered line of this scene, give the emotion and delivery in under 8 words. ' +
                'Reply only as "1. description".\n\nSCENE:\n' + P.script + '\n\nLINES:\n' +
                groups.map(function (g, i) { return (i + 1) + '. ' + g; }).join('\n'),
                { tool: 'scenePartner', maxTokens: 600 });
            String(reply).split('\n').forEach(function (row) {
                const m = row.match(/^\W*(\d+)[.)]\s*(.+)/);
                if (m && groups[m[1] - 1]) styles[groups[m[1] - 1]] = m[2].replace(/[*"]/g, '');
            });
        } catch (e) { /* use the default delivery */ }
        stylesReady();
        for (const g of groups) {
            if (id !== run || blocked) return;
            try { await getVoice(g); } catch (e) { /* the phone voice covers it */ }
        }
    }

    let ready = Promise.resolve();
    P.beginSession = function () {
        cache = {}; styles = {}; blocked = false; run++;
        player.src = SILENCE;
        player.play().catch(function () {});   // unlocks sound while you are tapping Start
        const id = run;
        ready = new Promise(function (resolve) {
            setTimeout(async function () {
                if (P.sessionActive && P.scripted) prepare(id, resolve);
                else resolve();
            }, 0);
            setTimeout(resolve, 6000);
        });
        return begin.apply(this, arguments);
    };

    P.speak = function (text) {
        const token = ++this.speechToken, self = this;
        this.speaking = true;
        this.setStatus('Preparing voice...');
        const fallback = function () {
            if (token !== self.speechToken) return;
            self.speaking = false;
            phoneSpeak.call(self, text);
        };
        ready.then(function () {
            const wait = new Promise(function (_, no) { setTimeout(function () { no(new Error('slow')); }, 15000); });
            return Promise.race([getVoice(text), wait]);
        }).then(function (url) {
            if (token !== self.speechToken) return;
            player.onended = function () {
                if (token !== self.speechToken) return;
                self.speaking = false;
                if (self.scripted && self.cursor >= self.lines.length) self.setStatus('End of scene. Tap End Rehearsal to log it.');
                else self.afterSpeech();
            };
            player.src = url;
            self.setStatus('Scene partner is speaking...');
            return player.play();
        }).catch(fallback);
    };

    P.startListening = function () {
        if (!this.speaking) player.pause();
        return listen.apply(this, arguments);
    };

    P.endSession = function () {
        run++;
        player.pause();
        this.speaking = false;
        return end.apply(this, arguments);
    };
})();
