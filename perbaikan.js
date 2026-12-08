// Tambalan Josjis Music. Muat SETELAH script utama, sebelum </body>.
(() => {
    const $ = (id) => document.getElementById(id);

    // MP3 dari server tanpa CORS jadi bisa diputar
    audioEl.removeAttribute('crossorigin');
    audioEl.addEventListener('error', () => {
        if (activeEngine !== 'html5' || !audioEl.getAttribute('src')) return;
        updatePlayStateUI(false);
        showToast('File audio tidak bisa dimuat. Cek link MP3.');
    });

    // ===== Spotify: dikendalikan lewat iFrame API resmi =====
    let api = null, ctl = null, creating = false, uri = '', auto = false, dur = 0, ended = false;
    $('spotify-player-wrapper').innerHTML = '<div id="sp-mount"></div><div id="spotify-embed-iframe" hidden></div>';

    function mountSpotify() {
        if (!api || !uri) return;
        if (ctl) { ctl.loadUri(uri); if (auto) ctl.play(); return; }
        if (creating) return;
        creating = true;
        api.createController($('sp-mount'), { uri, width: '100%', height: 152 }, (c) => {
            ctl = c;
            c.addListener('ready', () => { if (activeEngine === 'spotify' && auto) c.play(); });
            c.addListener('playback_update', ({ data }) => {
                if (activeEngine !== 'spotify') { if (!data.isPaused) c.pause(); return; }
                dur = data.duration / 1000;
                const pos = data.position / 1000;
                $('current-time').textContent = formatTime(pos);
                $('total-duration').textContent = formatTime(dur);
                if (dur > 0) $('progress-bar').value = (pos / dur) * 100;
                if (isPlaying === data.isPaused) updatePlayStateUI(!data.isPaused);
                const atEnd = dur > 0 && pos >= dur - 0.5;
                if (atEnd && !ended) { ended = true; handleTrackEnded(); }
                else if (!atEnd) ended = false;
            });
        });
    }
    window.onSpotifyIframeApiReady = (a) => { api = a; mountSpotify(); };
    const sdk = document.createElement('script');
    sdk.src = 'https://open.spotify.com/embed/iframe-api/v1';
    document.body.appendChild(sdk);

    $('progress-bar').addEventListener('input', (e) => {
        if (activeEngine === 'spotify' && ctl && dur > 0) ctl.seek((e.target.value / 100) * dur);
    });

    const oldLoad = loadTrack;
    loadTrack = (index, autoPlay = false, scroll = false) => {
        if (!playlist.length) return;
        if (ctl) ctl.pause();
        synthElapsed = 0;
        const i = ((index % playlist.length) + playlist.length) % playlist.length;
        const sp = parseSpotifyUrl(playlist[i].src);
        oldLoad(index, sp ? false : autoPlay, scroll);
        if (activeEngine !== 'youtube') ytVideoVisible = false;
        if (sp) {
            uri = `spotify:${sp.type}:${sp.id}`;
            auto = autoPlay;
            ended = false;
            mountSpotify();
        }
    };

    const oldPlay = playAudio, oldPause = pauseAudio;
    playAudio = () => {
        if (activeEngine !== 'spotify') return oldPlay();
        auto = true;
        if (ctl) ctl.resume();
        else showToast('Menyiapkan pemutar Spotify...');
    };
    pauseAudio = () => {
        if (activeEngine !== 'spotify') return oldPause();
        auto = false;
        if (ctl) ctl.pause();
        updatePlayStateUI(false);
    };

    // ===== Synth: jeda dan akhir lagu =====
    let token = 0;
    const oldStop = stopSynth;
    stopSynth = () => { token++; oldStop(); };
    startSynth = async () => {
        stopSynth();
        const mine = token;
        updatePlayStateUI(true);
        try {
            await Tone.start();
            if (mine !== token) return;
            synthInstrument = new Tone.PolySynth(Tone.Synth).toDestination();
            synthInstrument.volume.value = -10;
            const chords = [['C4','E4','G4','B4'], ['A3','C4','E4','G4'], ['F3','A3','C4','E4'], ['G3','B3','D4','F4']];
            let step = 0;
            const hit = () => synthInstrument.triggerAttackRelease(chords[step++ % 4], '2n');
            hit();
            synthLoop = setInterval(hit, 2200);
        } catch (_) {}
        if (mine !== token) return;
        synthTimerInterval = setInterval(() => {
            synthElapsed += 0.3;
            $('current-time').textContent = formatTime(synthElapsed);
            $('progress-bar').value = Math.min(100, (synthElapsed / synthDuration) * 100);
            if (synthElapsed >= synthDuration) {
                stopSynth();
                synthElapsed = 0;
                handleTrackEnded();
            }
        }, 300);
    };

    // ===== Urutkan & hapus lagu =====
    moveTrack = (index, delta) => {
        const target = index + delta;
        if (target < 0 || target >= playlist.length) return;
        const active = playlist[currentIndex];
        playlist.splice(target, 0, playlist.splice(index, 1)[0]);
        currentIndex = playlist.indexOf(active);
        saveToStorage();
        renderManagerList();
        renderPlaylist();
    };
    deleteTrack = (index) => {
        if (playlist.length <= 1) return showToast('Minimal harus ada 1 lagu di playlist.');
        const wasActive = index === currentIndex, wasPlaying = isPlaying;
        playlist.splice(index, 1);
        if (index < currentIndex) currentIndex--;
        if (currentIndex >= playlist.length) currentIndex = 0;
        saveToStorage();
        renderManagerList();
        if (wasActive) loadTrack(currentIndex, wasPlaying);
        else renderPlaylist();
        showToast('Lagu dihapus.');
    };

    // ===== File lokal: lagu sebelumnya tidak lagi rusak =====
    const resetFile = () => { tempLocalObjectUrl = null; $('input-audio-file').value = ''; };
    const oldAdd = openAddTrackModal, oldEdit = editCurrentTrack, oldFile = handleLocalFileSelect;
    openAddTrackModal = () => { resetFile(); oldAdd(); };
    editCurrentTrack = () => { resetFile(); oldEdit(); };
    handleLocalFileSelect = (e) => { tempLocalObjectUrl = null; oldFile(e); };

    // ===== Judul/artis berisi < > " tidak merusak tampilan =====
    const oldSave = saveTrackForm;
    saveTrackForm = (e) => {
        ['input-title', 'input-artist'].forEach((id) => {
            $(id).value = $(id).value.replace(/</g, '‹').replace(/>/g, '›').replace(/"/g, '”');
        });
        oldSave(e);
    };

    // ===== Salin kode =====
    copyExportCode = () => {
        const area = $('export-code-area');
        const fallback = () => {
            area.select();
            showToast(document.execCommand('copy') ? 'Kode disalin.' : 'Gagal menyalin, salin manual.');
        };
        if (!navigator.clipboard) return fallback();
        navigator.clipboard.writeText(area.value).then(() => showToast('Kode disalin.'), fallback);
    };
})();
