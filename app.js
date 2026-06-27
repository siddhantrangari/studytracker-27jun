// StudyTrack SaaS App Controller
// Backed by Supabase Cloud Storage with local redundancy

(function () {
  'use strict';

  // --- SUPABASE CONFIGURATION ---
  const SUPABASE_URL = 'https://itvnuzxsefnahckgdxag.supabase.co';
  const SUPABASE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Iml0dm51enhzZWZuYWhja2dkeGFnIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODI1MzY5MDgsImV4cCI6MjA5ODExMjkwOH0.hkRQD5YNEgerWK0rvXU0eqwi9TAnKoBUEeELVg1qNcQ';
  
  let supabase = null;
  let isSupabaseOnline = false;

  // Initialize Supabase Client
  try {
    if (window.supabase) {
      supabase = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
      isSupabaseOnline = true;
      console.log('Supabase client successfully initialized.');
    } else {
      console.warn('Supabase JS library not found. Falling back to local storage.');
    }
  } catch (err) {
    console.error('Failed to initialize Supabase client:', err);
  }

  // --- APPLICATION STATE ---
  let state = {
    deviceId: '',
    profile: {
      exam: 'UPSC',
      subscription_tier: 'free',
      streak_count: 0,
      last_study_date: null
    },
    subjects: [],
    sessions: [],
    activeSubject: null,
    
    // Timer engines
    timerMode: 'stopwatch', // 'stopwatch' or 'pomodoro'
    timerRunning: false,
    timerSeconds: 0,
    timerInterval: null,
    pomodoroDuration: 25 * 60, // Default 25 mins
    pomodoroRemaining: 25 * 60,
    sessionStartTime: null,
  };

  // Default subject templates by competitive exam
  const EXAM_DEFAULTS = {
    UPSC: [
      { name: 'GS Paper I (GS Core)', color: '#8b5cf6' },
      { name: 'Optional Subject', color: '#ec4899' },
      { name: 'GS Paper II (CSAT)', color: '#6366f1' } // unlocked on pro
    ],
    JEE: [
      { name: 'Physics', color: '#3b82f6' },
      { name: 'Chemistry', color: '#f97316' },
      { name: 'Mathematics', color: '#10b981' }
    ],
    NEET: [
      { name: 'Biology', color: '#10b981' },
      { name: 'Physics', color: '#3b82f6' },
      { name: 'Chemistry', color: '#f97316' }
    ],
    Custom: []
  };

  // Motivational Quotes for Focus Overlay and Reel Graphics
  const STUDY_QUOTES = [
    "Focus on the step in front of you, not the whole staircase.",
    "Your progress is quiet, but it is real. Keep going.",
    "Success is the sum of small efforts, repeated day in and day out.",
    "The secret of getting ahead is getting started.",
    "UPSC/JEE/NEET is a marathon, not a sprint. Pace yourself.",
    "Do not stop until you are proud.",
    "Small milestones lead to grand achievements."
  ];

  // --- PERSISTENCE & SYNC LAYER ---

  // Generate a standard UUID v4 string
  function generateUUID() {
    if (window.crypto && window.crypto.randomUUID) {
      return window.crypto.randomUUID();
    }
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
      const r = Math.random() * 16 | 0;
      const v = c === 'x' ? r : (r & 0x3 | 0x8);
      return v.toString(16);
    });
  }

  // Generate or fetch a persistent device ID
  function getOrCreateDeviceId() {
    let devId = localStorage.getItem('studytrack_device_id');
    if (!devId) {
      devId = 'device_' + Math.random().toString(36).substr(2, 9) + '_' + Date.now();
      localStorage.setItem('studytrack_device_id', devId);
    }
    return devId;
  }

  // Save state backup to localStorage
  function backupToLocal() {
    localStorage.setItem('studytrack_local_profile', JSON.stringify(state.profile));
    localStorage.setItem('studytrack_local_subjects', JSON.stringify(state.subjects));
    localStorage.setItem('studytrack_local_sessions', JSON.stringify(state.sessions));
  }

  // Load state from localStorage
  function loadFromLocal() {
    console.log('Loading state from local storage backup...');
    try {
      const localProfile = localStorage.getItem('studytrack_local_profile');
      const localSubjects = localStorage.getItem('studytrack_local_subjects');
      const localSessions = localStorage.getItem('studytrack_local_sessions');

      if (localProfile) state.profile = JSON.parse(localProfile);
      if (localSubjects) state.subjects = JSON.parse(localSubjects);
      if (localSessions) state.sessions = JSON.parse(localSessions);
      
      // Auto-set first subject if none active
      if (state.subjects.length > 0) {
        state.activeSubject = state.subjects[0];
      }
    } catch (e) {
      console.error('Error loading backup from local storage:', e);
    }
  }

  // Synchronize state with Supabase
  async function syncWithSupabase() {
    if (!isSupabaseOnline || !supabase) {
      loadFromLocal();
      updateUI();
      return;
    }

    showSpinner(true);
    const deviceId = state.deviceId;

    try {
      // 1. Fetch or create User Profile
      let { data: profileData, error: profileErr } = await supabase
        .from('studytrack_profiles')
        .select('*')
        .eq('device_id', deviceId)
        .maybeSingle();

      if (profileErr) throw profileErr;

      if (!profileData) {
        // Create initial profile
        const newProfile = {
          device_id: deviceId,
          exam: 'UPSC',
          subscription_tier: 'free',
          streak_count: 0,
          last_study_date: null
        };
        
        let { data: insertedProfile, error: insertErr } = await supabase
          .from('studytrack_profiles')
          .insert(newProfile)
          .select()
          .single();

        if (insertErr) throw insertErr;
        state.profile = insertedProfile;
      } else {
        state.profile = profileData;
      }

      // 2. Fetch Subjects
      let { data: dbSubjects, error: subjectsErr } = await supabase
        .from('studytrack_subjects')
        .select('*')
        .eq('device_id', deviceId);

      if (subjectsErr) throw subjectsErr;

      // 3. Fetch Sessions
      let { data: dbSessions, error: sessionsErr } = await supabase
        .from('studytrack_sessions')
        .select('*')
        .eq('device_id', deviceId);

      if (sessionsErr) throw sessionsErr;

      state.subjects = dbSubjects || [];
      state.sessions = dbSessions || [];

      // 4. Populate defaults if fresh user
      if (state.subjects.length === 0) {
        await populateDefaultSubjects();
      }

      // Set active subject
      if (state.subjects.length > 0) {
        state.activeSubject = state.subjects[0];
      }

      // Backup locally
      backupToLocal();
      showToast('Synced successfully with Supabase Cloud ⚡');

    } catch (err) {
      console.error('Supabase Sync error. Falling back to local state:', err);
      const errMsg = err.message || err.details || (typeof err === 'object' ? JSON.stringify(err) : String(err));
      showToast(`Sync failed: ${errMsg}. Switched to offline local storage.`, 'warning');
      isSupabaseOnline = false; // Disable remote queries temporarily
      loadFromLocal();
    } finally {
      showSpinner(false);
      updateUI();
    }
  }

  // Populate default subjects based on exam
  async function populateDefaultSubjects() {
    const exam = state.profile.exam;
    const defaults = EXAM_DEFAULTS[exam] || [];
    
    // In free tier, restrict initial creation to 2 subjects
    const limit = state.profile.subscription_tier === 'pro' ? defaults.length : Math.min(2, defaults.length);
    
    const subjectsToCreate = defaults.slice(0, limit);

    for (const sub of subjectsToCreate) {
      const subId = generateUUID();
      if (isSupabaseOnline && supabase) {
        try {
          const { data, error } = await supabase
            .from('studytrack_subjects')
            .insert({
              id: subId,
              device_id: state.deviceId,
              name: sub.name,
              color: sub.color
            })
            .select()
            .single();
          
          if (!error && data) {
            state.subjects.push(data);
          }
        } catch (e) {
          console.error(e);
        }
      } else {
        // Local generation
        state.subjects.push({
          id: subId,
          device_id: state.deviceId,
          name: sub.name,
          color: sub.color
        });
      }
    }
    backupToLocal();
  }

  // Save new subject to database
  async function dbAddSubject(name, color) {
    // Enforce tier subject limit (Free up to 2, Pro unlimited)
    const limit = 2;
    if (state.profile.subscription_tier === 'free' && state.subjects.length >= limit) {
      openUpgradeModal();
      return false;
    }

    showSpinner(true);
    let newSubject = null;
    const subId = generateUUID();

    if (isSupabaseOnline && supabase) {
      try {
        const { data, error } = await supabase
          .from('studytrack_subjects')
          .insert({
            id: subId,
            device_id: state.deviceId,
            name: name,
            color: color
          })
          .select()
          .single();

        if (error) throw error;
        newSubject = data;
      } catch (err) {
        console.error('Error saving subject to Supabase:', err);
        showToast('Supabase write failed, saved locally.', 'warning');
      }
    }

    if (!newSubject) {
      // Offline fallback
      newSubject = {
        id: subId,
        device_id: state.deviceId,
        name: name,
        color: color
      };
    }

    state.subjects.push(newSubject);
    state.activeSubject = newSubject;
    backupToLocal();
    showSpinner(false);
    updateUI();
    showToast(`Added subject: ${name}`);
    return true;
  }

  // Delete subject
  async function dbDeleteSubject(subjectId) {
    showSpinner(true);
    let success = false;

    if (isSupabaseOnline && supabase) {
      try {
        const { error } = await supabase
          .from('studytrack_subjects')
          .delete()
          .eq('id', subjectId)
          .eq('device_id', state.deviceId);

        if (error) throw error;
        success = true;
      } catch (err) {
        console.error('Error deleting subject in Supabase:', err);
      }
    }

    // Local filter anyway (either for sync or local mode)
    state.subjects = state.subjects.filter(s => s.id !== subjectId);
    state.sessions = state.sessions.filter(s => s.subject_id !== subjectId);
    
    if (state.activeSubject && state.activeSubject.id === subjectId) {
      state.activeSubject = state.subjects[0] || null;
    }

    backupToLocal();
    showSpinner(false);
    updateUI();
    showToast('Deleted subject and associated logs');
  }

  // Update exam profile
  async function dbUpdateExam(examName) {
    state.profile.exam = examName;
    backupToLocal();
    
    if (isSupabaseOnline && supabase) {
      try {
        const { error } = await supabase
          .from('studytrack_profiles')
          .update({ exam: examName })
          .eq('device_id', state.deviceId);
        if (error) throw error;
      } catch (e) {
        console.error(e);
      }
    }

    // If new exam, auto populate subjects if subject list is empty
    if (state.subjects.length === 0) {
      await populateDefaultSubjects();
    }
    
    updateUI();
    showToast(`Switched exam track to ${examName}`);
  }

  // Log study session
  async function dbLogSession(durationMinutes, dateString) {
    if (!state.activeSubject) {
      showToast('Please select or create a subject first!', 'warning');
      return;
    }

    showSpinner(true);
    let success = false;
    let newSession = null;
    const sessionId = generateUUID();

    if (isSupabaseOnline && supabase) {
      try {
        const { data, error } = await supabase
          .from('studytrack_sessions')
          .insert({
            id: sessionId,
            device_id: state.deviceId,
            subject_id: state.activeSubject.id,
            duration_minutes: parseFloat(durationMinutes.toFixed(1)),
            study_date: dateString
          })
          .select()
          .single();

        if (error) throw error;
        newSession = data;
        success = true;
      } catch (err) {
        console.error('Error logging session in Supabase:', err);
      }
    }

    if (!newSession) {
      // Local log
      newSession = {
        id: sessionId,
        device_id: state.deviceId,
        subject_id: state.activeSubject.id,
        duration_minutes: parseFloat(durationMinutes.toFixed(1)),
        study_date: dateString,
        created_at: new Date().toISOString()
      };
      state.sessions.push(newSession);
      success = true;
    } else {
      state.sessions.push(newSession);
    }

    // Recalculate streak count
    calculateStreak(dateString);

    if (isSupabaseOnline && supabase) {
      try {
        await supabase
          .from('studytrack_profiles')
          .update({
            streak_count: state.profile.streak_count,
            last_study_date: state.profile.last_study_date
          })
          .eq('device_id', state.deviceId);
      } catch (e) {
        console.error(e);
      }
    }

    backupToLocal();
    showSpinner(false);
    updateUI();
    showToast(`Logged ${durationMinutes.toFixed(0)}m of ${state.activeSubject.name}! 🔥`);
  }

  // Upgrade subscription to Pro (₹99/month simulation)
  async function dbUpgradeToPro() {
    showSpinner(true);
    state.profile.subscription_tier = 'pro';
    backupToLocal();

    if (isSupabaseOnline && supabase) {
      try {
        const { error } = await supabase
          .from('studytrack_profiles')
          .update({ subscription_tier: 'pro' })
          .eq('device_id', state.deviceId);

        if (error) throw error;
      } catch (err) {
        console.error('Error upgrading in Supabase:', err);
      }
    }

    // Unlock default third subject if applicable
    const defaults = EXAM_DEFAULTS[state.profile.exam] || [];
    if (state.subjects.length < defaults.length) {
      // Add the remaining default subjects that were locked
      for (let i = state.subjects.length; i < defaults.length; i++) {
        const sub = defaults[i];
        await dbAddSubject(sub.name, sub.color);
      }
    }

    showSpinner(false);
    updateUI();
    showToast('🎉 Upgraded to PRO! Unlimited subjects & reports unlocked.');
  }

  // --- LOGIC CALCULATIONS ---

  // Streak Tracker Calculator
  function calculateStreak(newStudyDateStr) {
    const todayStr = getLocalDateString(new Date());
    const yesterdayStr = getLocalDateString(new Date(Date.now() - 86400000));
    
    const lastStudyDate = state.profile.last_study_date;
    
    if (!lastStudyDate) {
      state.profile.streak_count = 1;
      state.profile.last_study_date = newStudyDateStr;
      return;
    }

    if (lastStudyDate === newStudyDateStr) {
      // Already studied today, streak remains unchanged
      return;
    }

    if (lastStudyDate === yesterdayStr || (lastStudyDate === todayStr && newStudyDateStr === todayStr)) {
      // Studied yesterday, increment streak
      state.profile.streak_count += 1;
      state.profile.last_study_date = newStudyDateStr;
    } else {
      // Streak broken, reset to 1
      state.profile.streak_count = 1;
      state.profile.last_study_date = newStudyDateStr;
    }
  }

  // Clean helper to format dates in local timezone YYYY-MM-DD
  function getLocalDateString(dateObj) {
    const offset = dateObj.getTimezoneOffset();
    const localDate = new Date(dateObj.getTime() - (offset * 60 * 1000));
    return localDate.toISOString().split('T')[0];
  }

  // Get total study minutes logged today
  function getMinutesStudiedToday() {
    const todayStr = getLocalDateString(new Date());
    return state.sessions
      .filter(s => s.study_date === todayStr)
      .reduce((sum, s) => sum + parseFloat(s.duration_minutes), 0);
  }

  // Calculate consistency block styles and minutes for the last 7 days
  function getWeeklyConsistencyData() {
    const data = [];
    const daysOfWeek = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    
    // Get last 7 days starting from 6 days ago up to today
    for (let i = 6; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const dateStr = getLocalDateString(d);
      const dayName = daysOfWeek[d.getDay()];
      
      const mins = state.sessions
        .filter(s => s.study_date === dateStr)
        .reduce((sum, s) => sum + parseFloat(s.duration_minutes), 0);
        
      data.push({ dayName, mins, dateStr });
    }
    return data;
  }

  // Get weekly total study time
  function getWeeklyTotalMinutes() {
    // Sum of all sessions in the last 7 days
    const consistency = getWeeklyConsistencyData();
    const dateStrings = consistency.map(c => c.dateStr);
    return state.sessions
      .filter(s => dateStrings.includes(s.study_date))
      .reduce((sum, s) => sum + parseFloat(s.duration_minutes), 0);
  }

  // --- TIMER MOTOR ENGINE ---

  function startTimer() {
    if (state.timerRunning) return;
    
    if (!state.activeSubject) {
      showToast('Select a subject before starting the timer!', 'warning');
      return;
    }

    state.timerRunning = true;
    state.sessionStartTime = new Date();
    
    document.getElementById('btn-timer-start').textContent = 'Running';
    document.getElementById('btn-timer-start').disabled = true;
    document.getElementById('btn-timer-pause').disabled = false;
    document.getElementById('btn-timer-log').disabled = false;
    
    // Focus overlay buttons sync
    document.getElementById('btn-focus-pause').textContent = 'Pause';
    document.getElementById('btn-focus-log').disabled = false;

    document.getElementById('timer-status').textContent = 'Focusing';

    state.timerInterval = setInterval(() => {
      if (state.timerMode === 'stopwatch') {
        state.timerSeconds++;
        updateTimerDisplay(state.timerSeconds);
        // Animate progress ring (fills up every hour)
        const percent = (state.timerSeconds % 3600) / 3600;
        setTimerRingOffset(percent);
      } else {
        // Pomodoro Mode
        if (state.pomodoroRemaining > 0) {
          state.pomodoroRemaining--;
          updateTimerDisplay(state.pomodoroRemaining);
          const percent = state.pomodoroRemaining / state.pomodoroDuration;
          setTimerRingOffset(percent);
        } else {
          // Pomodoro finished!
          triggerPomodoroAlert();
        }
      }
    }, 1000);
  }

  function pauseTimer() {
    if (!state.timerRunning) return;
    
    clearInterval(state.timerInterval);
    state.timerRunning = false;
    
    document.getElementById('btn-timer-start').textContent = 'Resume';
    document.getElementById('btn-timer-start').disabled = false;
    document.getElementById('btn-timer-pause').disabled = true;
    document.getElementById('timer-status').textContent = 'Paused';

    document.getElementById('btn-focus-pause').textContent = 'Resume';
  }

  function stopAndLogTimer() {
    if (!state.timerRunning && state.timerSeconds === 0 && state.pomodoroRemaining === state.pomodoroDuration) return;

    clearInterval(state.timerInterval);
    state.timerRunning = false;

    // Calculate total minutes studied
    let secondsStudied = 0;
    if (state.timerMode === 'stopwatch') {
      secondsStudied = state.timerSeconds;
    } else {
      secondsStudied = state.pomodoroDuration - state.pomodoroRemaining;
    }

    const minutesStudied = secondsStudied / 60;
    
    // Reset timers
    state.timerSeconds = 0;
    state.pomodoroRemaining = state.pomodoroDuration;
    
    // Reset UI
    document.getElementById('btn-timer-start').textContent = 'Start';
    document.getElementById('btn-timer-start').disabled = false;
    document.getElementById('btn-timer-pause').disabled = true;
    document.getElementById('btn-timer-log').disabled = true;
    document.getElementById('btn-focus-log').disabled = true;
    document.getElementById('timer-status').textContent = 'Idle';
    
    updateTimerDisplay(state.timerMode === 'stopwatch' ? 0 : state.pomodoroDuration);
    setTimerRingOffset(state.timerMode === 'stopwatch' ? 0 : 1);

    // Close distraction free if open
    closeFocusOverlay();

    if (minutesStudied < 0.1) {
      showToast('Study session too short to log (min 6 seconds)!', 'warning');
      return;
    }

    // Save
    const todayStr = getLocalDateString(new Date());
    dbLogSession(minutesStudied, todayStr);
  }

  function setTimerRingOffset(percent) {
    const ring = document.getElementById('timer-progress-fill');
    if (!ring) return;
    const circumference = 2 * Math.PI * 95; // 596.9
    const offset = circumference - (percent * circumference);
    ring.style.strokeDashoffset = offset;
  }

  function updateTimerDisplay(totalSeconds) {
    const hrs = Math.floor(totalSeconds / 3600);
    const mins = Math.floor((totalSeconds % 3600) / 60);
    const secs = totalSeconds % 60;
    
    const formatted = [
      hrs.toString().padStart(2, '0'),
      mins.toString().padStart(2, '0'),
      secs.toString().padStart(2, '0')
    ].join(':');
    
    document.getElementById('timer-text').textContent = formatted;
    document.getElementById('focus-timer-text').textContent = formatted;
  }

  function switchTimerMode(mode) {
    if (state.timerRunning) {
      showToast('Cannot switch mode while timer is running!', 'warning');
      return;
    }
    state.timerMode = mode;
    
    const stopwatchTab = document.getElementById('mode-stopwatch');
    const pomodoroTab = document.getElementById('mode-pomodoro');
    const pomoControls = document.getElementById('pomo-controls');

    if (mode === 'stopwatch') {
      stopwatchTab.classList.add('active');
      pomodoroTab.classList.remove('active');
      pomoControls.classList.add('hidden');
      updateTimerDisplay(0);
      setTimerRingOffset(0);
    } else {
      pomodoroTab.classList.add('active');
      stopwatchTab.classList.remove('active');
      pomoControls.classList.remove('hidden');
      state.pomodoroRemaining = state.pomodoroDuration;
      updateTimerDisplay(state.pomodoroDuration);
      setTimerRingOffset(1);
    }
  }

  function triggerPomodoroAlert() {
    clearInterval(state.timerInterval);
    state.timerRunning = false;
    
    // Play sound notification using AudioContext synthesizer
    try {
      const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      const oscillator = audioCtx.createOscillator();
      const gainNode = audioCtx.createGain();
      
      oscillator.connect(gainNode);
      gainNode.connect(audioCtx.destination);
      
      oscillator.type = 'sine';
      oscillator.frequency.value = 587.33; // D5 note
      gainNode.gain.setValueAtTime(0.5, audioCtx.currentTime);
      
      oscillator.start();
      setTimeout(() => {
        oscillator.stop();
        audioCtx.close();
      }, 800);
    } catch (e) {
      console.warn('Synth alert not supported on this browser.');
    }

    alert('⏰ Pomodoro session finished! Take a break and log your study time.');
    stopAndLogTimer();
  }

  // --- CUSTOM GRAPHIC DRAWING (VANILLA CANVAS) ---

  // 1. Donut Chart: Subject split
  function renderDonutChart() {
    const canvas = document.getElementById('donut-chart');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const legendContainer = document.getElementById('donut-legend');
    
    legendContainer.innerHTML = '';
    
    // Clear canvas
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    
    const weeklyConsistency = getWeeklyConsistencyData();
    const dateStrings = weeklyConsistency.map(c => c.dateStr);
    
    // Aggregate minutes by subject in the current week
    const subjectMap = {};
    state.subjects.forEach(sub => {
      subjectMap[sub.id] = {
        name: sub.name,
        color: sub.color,
        mins: 0
      };
    });
    
    state.sessions.forEach(sess => {
      if (dateStrings.includes(sess.study_date) && subjectMap[sess.subject_id]) {
        subjectMap[sess.subject_id].mins += parseFloat(sess.duration_minutes);
      }
    });

    const activeData = Object.values(subjectMap).filter(item => item.mins > 0);
    const totalMins = activeData.reduce((sum, item) => sum + item.mins, 0);

    const centerX = canvas.width / 2;
    const centerY = canvas.height / 2;
    const radius = Math.min(centerX, centerY) - 15;
    const innerRadius = radius * 0.6;

    if (totalMins === 0) {
      // Draw empty placeholder donut
      ctx.beginPath();
      ctx.arc(centerX, centerY, radius, 0, 2 * Math.PI);
      ctx.strokeStyle = '#334155'; // Slate-700
      ctx.lineWidth = radius - innerRadius;
      ctx.stroke();
      
      // Center Text
      ctx.fillStyle = '#94a3b8';
      ctx.font = "bold 13px Outfit";
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText("No studies logged", centerX, centerY);
      return;
    }

    let startAngle = -0.5 * Math.PI; // Start at 12 o'clock

    activeData.forEach(item => {
      const sliceAngle = (item.mins / totalMins) * 2 * Math.PI;
      
      ctx.beginPath();
      // Outer arc
      ctx.arc(centerX, centerY, radius, startAngle, startAngle + sliceAngle);
      ctx.strokeStyle = item.color;
      ctx.lineWidth = radius - innerRadius;
      ctx.stroke();
      
      startAngle += sliceAngle;

      // Render legend item
      const percentage = ((item.mins / totalMins) * 100).toFixed(0);
      const legEl = document.createElement('div');
      legEl.className = 'legend-item';
      legEl.innerHTML = `
        <span class="color-swatch" style="background-color: ${item.color}"></span>
        <span>${item.name} (${percentage}%)</span>
      `;
      legendContainer.appendChild(legEl);
    });

    // Draw center dark circle cover
    ctx.beginPath();
    ctx.arc(centerX, centerY, innerRadius, 0, 2 * Math.PI);
    ctx.fillStyle = '#1e293b'; // slate-800 matching theme card
    ctx.fill();

    // Center Summary hours
    ctx.fillStyle = '#f8fafc';
    ctx.font = "bold 15px Outfit";
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    
    const hrs = (totalMins / 60).toFixed(1);
    ctx.fillText(`${hrs} hrs`, centerX, centerY - 5);
    ctx.fillStyle = '#94a3b8';
    ctx.font = "500 10px Outfit";
    ctx.fillText("this week", centerX, centerY + 12);
  }

  // 2. Bar Chart: 7-Day Hours Trend
  function renderBarChart() {
    const canvas = document.getElementById('bar-chart');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    const weeklyData = getWeeklyConsistencyData(); // Returns 7 entries of {dayName, mins, dateStr}
    const maxMins = Math.max(...weeklyData.map(w => w.mins), 240); // Max minutes, default min scale 4 hrs (240 mins)

    const paddingLeft = 30;
    const paddingRight = 10;
    const paddingTop = 20;
    const paddingBottom = 25;

    const chartWidth = canvas.width - paddingLeft - paddingRight;
    const chartHeight = canvas.height - paddingTop - paddingBottom;

    // Draw horizontal background gridlines (every 2 hours)
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.05)';
    ctx.lineWidth = 1;
    ctx.fillStyle = '#64748b'; // slate-500
    ctx.font = "10px JetBrains Mono";
    ctx.textAlign = "right";

    const lines = 4;
    for (let i = 0; i <= lines; i++) {
      const y = paddingTop + (chartHeight * (1 - i / lines));
      const hours = ((maxMins / 60) * (i / lines)).toFixed(1);
      
      // Grid line
      ctx.beginPath();
      ctx.moveTo(paddingLeft, y);
      ctx.lineTo(canvas.width - paddingRight, y);
      ctx.stroke();
      
      // Label
      ctx.fillText(`${hours}h`, paddingLeft - 5, y + 4);
    }

    // Draw columns
    const colCount = weeklyData.length;
    const colGap = 8;
    const colWidth = (chartWidth - (colGap * (colCount - 1))) / colCount;

    weeklyData.forEach((data, index) => {
      const colHeight = (data.mins / maxMins) * chartHeight;
      const x = paddingLeft + (index * (colWidth + colGap));
      const y = canvas.height - paddingBottom - colHeight;

      // Draw bar outline / fill gradient
      const gradient = ctx.createLinearGradient(x, y, x, canvas.height - paddingBottom);
      
      // Choose color based on study intensity
      if (data.mins >= 240) {
        gradient.addColorStop(0, '#ec4899'); // Glowing pink accent for goal met
        gradient.addColorStop(1, '#8b5cf6');
      } else if (data.mins > 0) {
        gradient.addColorStop(0, '#8b5cf6'); // Violet for partial studies
        gradient.addColorStop(1, '#6366f1');
      } else {
        gradient.addColorStop(0, '#334155'); // Slate for no studies
        gradient.addColorStop(1, '#1e293b');
      }

      ctx.fillStyle = gradient;
      
      // Rounded bar corners using path
      ctx.beginPath();
      ctx.roundRect(x, y, colWidth, colHeight > 4 ? colHeight : 4, [4, 4, 0, 0]);
      ctx.fill();

      // Label under columns
      ctx.fillStyle = '#94a3b8';
      ctx.font = "600 10px Outfit";
      ctx.textAlign = 'center';
      ctx.fillText(data.dayName, x + colWidth / 2, canvas.height - 8);
    });
  }

  // 3. Instagram Reels Story Graphic Card (9:16 PNG Generator)
  function renderReelStoryCard() {
    const canvas = document.getElementById('reel-canvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    
    // Story aspect ratio 360 x 640
    const w = canvas.width;
    const h = canvas.height;

    // 1. Dark Gradient Backdrop
    const bgGrad = ctx.createLinearGradient(0, 0, 0, h);
    bgGrad.addColorStop(0, '#0f172a'); // slate-900
    bgGrad.addColorStop(0.5, '#1e1b4b'); // deep indigo-950
    bgGrad.addColorStop(1, '#020617'); // slate-950
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, w, h);

    // 2. Add subtle background circle patterns
    ctx.beginPath();
    ctx.arc(w - 20, 100, 150, 0, 2 * Math.PI);
    ctx.fillStyle = 'rgba(139, 92, 246, 0.05)';
    ctx.fill();
    
    ctx.beginPath();
    ctx.arc(30, h - 100, 120, 0, 2 * Math.PI);
    ctx.fillStyle = 'rgba(236, 72, 153, 0.03)';
    ctx.fill();

    // 3. Title Header & Date
    ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.roundRect(24, 28, w - 48, 32, 16);
    ctx.fill();

    ctx.fillStyle = '#a78bfa';
    ctx.font = "bold 10px Outfit";
    ctx.textAlign = 'center';
    ctx.fillText("⚡ STUDYTRACK DAILY LOG", w / 2, 48);

    const today = new Date();
    const dateOptions = { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' };
    const dateStr = today.toLocaleDateString('en-IN', dateOptions);

    ctx.fillStyle = '#f8fafc';
    ctx.font = "800 24px Outfit";
    ctx.textAlign = 'left';
    ctx.fillText("Today's Focus Log", 28, 110);
    
    ctx.fillStyle = '#94a3b8';
    ctx.font = "500 13px Outfit";
    ctx.fillText(dateStr, 28, 130);

    // 4. Large Hours Display
    const minsToday = getMinutesStudiedToday();
    const hrsToday = (minsToday / 60).toFixed(1);

    ctx.fillStyle = '#f8fafc';
    ctx.font = "800 64px Outfit";
    ctx.fillText(hrsToday, 28, 210);
    
    ctx.fillStyle = '#ec4899';
    ctx.font = "bold 13px Outfit";
    ctx.fillText("HOURS STUDIED TODAY", 30, 232);

    // 5. Streak Flame badge
    const streakNum = state.profile.streak_count || 0;
    ctx.beginPath();
    ctx.roundRect(w - 130, 165, 102, 34, 17);
    ctx.fillStyle = 'rgba(245, 158, 11, 0.12)';
    ctx.strokeStyle = 'rgba(245, 158, 11, 0.3)';
    ctx.lineWidth = 1;
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#f59e0b';
    ctx.font = "bold 12px Outfit";
    ctx.textAlign = 'center';
    ctx.fillText(`🔥 ${streakNum} Day Streak`, w - 79, 187);

    // 6. Subject Progress Bars list
    ctx.fillStyle = '#f8fafc';
    ctx.font = "800 15px Outfit";
    ctx.textAlign = 'left';
    ctx.fillText("Subject Breakdown", 28, 285);

    // Collect daily time per subject
    const todayStr = getLocalDateString(today);
    const subAgg = {};
    state.subjects.forEach(s => {
      subAgg[s.id] = { name: s.name, color: s.color, mins: 0 };
    });
    state.sessions.forEach(s => {
      if (s.study_date === todayStr && subAgg[s.subject_id]) {
        subAgg[s.subject_id].mins += parseFloat(s.duration_minutes);
      }
    });

    const activeSubs = Object.values(subAgg);
    let renderY = 315;
    const barMaxWidth = w - 56;

    if (minsToday === 0) {
      ctx.fillStyle = '#475569';
      ctx.font = "italic 13px Outfit";
      ctx.fillText("No hours logged yet today. Start your timer!", 28, renderY + 20);
    } else {
      activeSubs.forEach(item => {
        if (item.mins === 0) return;
        
        const percent = item.mins / minsToday;
        const formattedHrs = (item.mins / 60).toFixed(1);

        // Subject Title
        ctx.fillStyle = '#f8fafc';
        ctx.font = "600 12px Outfit";
        ctx.fillText(item.name, 28, renderY);

        // Subject hours info right-aligned
        ctx.textAlign = 'right';
        ctx.fillStyle = '#cbd5e1';
        ctx.fillText(`${formattedHrs}h (${(percent * 100).toFixed(0)}%)`, w - 28, renderY);
        ctx.textAlign = 'left';

        // Track bar
        ctx.beginPath();
        ctx.roundRect(28, renderY + 8, barMaxWidth, 6, 3);
        ctx.fillStyle = '#1e293b';
        ctx.fill();

        // Fill bar
        ctx.beginPath();
        ctx.roundRect(28, renderY + 8, barMaxWidth * percent, 6, 3);
        ctx.fillStyle = item.color;
        ctx.fill();

        renderY += 45;
      });
    }

    // 7. Motivational Quote Box
    const quoteIndex = Math.floor(Math.abs(Math.sin(today.getDate())) * STUDY_QUOTES.length) % STUDY_QUOTES.length;
    const quoteStr = STUDY_QUOTES[quoteIndex];

    const quoteY = h - 160;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.02)';
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.05)';
    ctx.beginPath();
    ctx.roundRect(24, quoteY, w - 48, 80, 12);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#94a3b8';
    ctx.font = "italic 11px Outfit";
    ctx.textAlign = 'center';
    wrapText(ctx, `"${quoteStr}"`, w / 2, quoteY + 26, w - 80, 16);

    // 8. Footer Watermark
    ctx.fillStyle = '#64748b';
    ctx.font = "bold 11px Outfit";
    ctx.fillText("studytrack.in", w / 2, h - 35);
    ctx.font = "500 9px Outfit";
    ctx.fillText("PREPARE FOR COMPETITIVE EXAMS", w / 2, h - 22);

    // Update download link
    const downloadBtn = document.getElementById('btn-download-reel-img');
    if (downloadBtn) {
      downloadBtn.href = canvas.toDataURL('image/png');
    }
  }

  // Text Wrapping helper for Canvas quotes
  function wrapText(context, text, x, y, maxWidth, lineHeight) {
    const words = text.split(' ');
    let line = '';
    let currentY = y;

    for (let n = 0; n < words.length; n++) {
      let testLine = line + words[n] + ' ';
      let metrics = context.measureText(testLine);
      let testWidth = metrics.width;
      
      if (testWidth > maxWidth && n > 0) {
        context.fillText(line, x, currentY);
        line = words[n] + ' ';
        currentY += lineHeight;
      } else {
        line = testLine;
      }
    }
    context.fillText(line, x, currentY);
  }

  // --- UI RENDER ENGINE ---

  function updateUI() {
    // 1. Update Profile & Streak badges
    document.getElementById('exam-select').value = state.profile.exam;
    document.getElementById('streak-count').textContent = state.profile.streak_count;
    
    const tierBadge = document.getElementById('tier-toggle-btn');
    if (state.profile.subscription_tier === 'pro') {
      tierBadge.className = 'tier-badge pro-tier';
      tierBadge.innerHTML = '👑 Pro Premium';
    } else {
      tierBadge.className = 'tier-badge free-tier';
      tierBadge.innerHTML = 'Free Tier <span class="upgrade-hint">(Upgrade)</span>';
    }

    // 2. Active Subject indicator
    const activeSubColor = document.getElementById('active-subject-color');
    const activeSubName = document.getElementById('active-subject-name');
    
    if (state.activeSubject) {
      activeSubColor.style.backgroundColor = state.activeSubject.color;
      activeSubName.textContent = state.activeSubject.name;
      
      // Update immersive focus overlay subject text
      document.getElementById('focus-subject-display').textContent = state.activeSubject.name;
      document.getElementById('focus-subject-display').style.borderColor = state.activeSubject.color;
      document.getElementById('focus-subject-display').style.color = state.activeSubject.color;
    } else {
      activeSubColor.style.backgroundColor = 'transparent';
      activeSubName.textContent = 'Select a subject below';
    }

    // 3. Subject List rendering
    const listContainer = document.getElementById('subject-list-container');
    listContainer.innerHTML = '';

    // Count totals per subject
    const subTotals = {};
    state.subjects.forEach(s => {
      subTotals[s.id] = 0;
    });
    state.sessions.forEach(s => {
      if (subTotals[s.subject_id] !== undefined) {
        subTotals[s.subject_id] += parseFloat(s.duration_minutes);
      }
    });

    state.subjects.forEach(sub => {
      const isActive = state.activeSubject && state.activeSubject.id === sub.id;
      const hours = (subTotals[sub.id] / 60).toFixed(1);
      
      const itemEl = document.createElement('li');
      itemEl.className = `subject-item ${isActive ? 'active' : ''}`;
      
      itemEl.innerHTML = `
        <div class="subject-info">
          <span class="color-swatch" style="background-color: ${sub.color}"></span>
          <span class="subject-name">${sub.name}</span>
        </div>
        <div class="subject-info">
          <span class="subject-time">${hours}h</span>
          <span class="btn-delete-sub" data-id="${sub.id}" title="Delete Subject">&times;</span>
        </div>
      `;

      // Select subject on click
      itemEl.addEventListener('click', (e) => {
        // Exclude delete button click
        if (e.target.classList.contains('btn-delete-sub')) {
          e.stopPropagation();
          dbDeleteSubject(e.target.dataset.id);
          return;
        }
        
        if (state.timerRunning) {
          showToast('Cannot switch subject during active session!', 'warning');
          return;
        }
        state.activeSubject = sub;
        updateUI();
      });

      listContainer.appendChild(itemEl);
    });

    // Update count indicator
    const limit = 2;
    const countBadge = document.getElementById('subject-count-badge');
    if (state.profile.subscription_tier === 'pro') {
      countBadge.textContent = `${state.subjects.length} Subjects`;
    } else {
      countBadge.textContent = `${state.subjects.length}/${limit} Subjects`;
    }

    // 4. Daily Goal calculations (4-hour focus target)
    const minsToday = getMinutesStudiedToday();
    const hrsToday = (minsToday / 60).toFixed(1);
    
    document.getElementById('goal-progress-text').textContent = `${hrsToday}h / 4.0h`;
    
    // Set progress bar (cap 100%)
    const pct = Math.min((minsToday / 240) * 100, 100);
    document.getElementById('goal-progress-bar').style.width = `${pct}%`;

    // 5. Weekly Consistency blocks
    const consistencyData = getWeeklyConsistencyData();
    const consistencyContainer = document.getElementById('weekly-streak-grid-elements');
    consistencyContainer.innerHTML = '';

    consistencyData.forEach(item => {
      const block = document.createElement('div');
      
      // Determine color intensity class
      let levelClass = 'streak-level-none';
      if (item.mins >= 240) {
        levelClass = 'streak-level-high';
      } else if (item.mins >= 120) {
        levelClass = 'streak-level-medium';
      } else if (item.mins > 0) {
        levelClass = 'streak-level-low';
      }

      block.className = `streak-day-block ${levelClass}`;
      block.innerHTML = `
        <span class="streak-day-name">${item.dayName}</span>
        <span class="streak-day-val">${(item.mins / 60).toFixed(1)}h</span>
      `;
      consistencyContainer.appendChild(block);
    });

    // 6. Analytics Total Stats
    const totalWeeklyMins = getWeeklyTotalMinutes();
    const totalWeeklyHoursStr = `${Math.floor(totalWeeklyMins / 60)}h ${Math.round(totalWeeklyMins % 60)}m`;
    const avgDailyMins = totalWeeklyMins / 7;
    const avgDailyHoursStr = `${Math.floor(avgDailyMins / 60)}h ${Math.round(avgDailyMins % 60)}m`;

    document.getElementById('weekly-total-time').textContent = totalWeeklyHoursStr;
    document.getElementById('weekly-avg-time').textContent = avgDailyHoursStr;

    // Draw charts
    renderDonutChart();
    renderBarChart();
  }

  // --- MOCK UPGRADES & FORMS ---

  function openUpgradeModal() {
    const modal = document.getElementById('upgrade-modal');
    if (modal) modal.showModal();
  }

  function closeUpgradeModal() {
    const modal = document.getElementById('upgrade-modal');
    if (modal) modal.close();
  }

  function openCheckoutModal() {
    closeUpgradeModal();
    const modal = document.getElementById('checkout-modal');
    if (modal) modal.showModal();
  }

  function closeCheckoutModal() {
    const modal = document.getElementById('checkout-modal');
    if (modal) modal.close();
  }

  // Razorpay Checkout Integration
  function launchRazorpayCheckout() {
    closeUpgradeModal();
    
    if (!window.Razorpay) {
      showToast('Razorpay SDK could not be loaded. Switched to offline simulation.', 'warning');
      openCheckoutModal(); // Fallback to our custom simulated credit card payment if SDK fails
      return;
    }

    const options = {
      key: 'rzp_test_SwqquWZp1VDDGx',
      amount: 9900, // Amount is in currency subunits. ₹99.00 = 9900 paise
      currency: 'INR',
      name: 'StudyTrack Pro',
      description: 'Unlock unlimited subjects + weekly reports',
      image: 'https://cdn-icons-png.flaticon.com/512/3652/3652191.png',
      handler: function (response) {
        console.log('Razorpay payment successful. Payment ID:', response.razorpay_payment_id);
        dbUpgradeToPro();
        showToast('Payment successful via Razorpay! 👑');
      },
      prefill: {
        name: 'Siddhant Rangari',
        email: 'siddhant@studytrack.in',
        contact: '9999999999'
      },
      theme: {
        color: '#8b5cf6' // Violet-500 matching study tracker accent theme
      },
      modal: {
        ondismiss: function() {
          showToast('Payment cancelled.', 'warning');
        }
      }
    };

    try {
      const rzp = new window.Razorpay(options);
      rzp.open();
    } catch (e) {
      console.error('Error starting Razorpay checkout:', e);
      showToast('Failed to start Razorpay. Using simulation fallback.', 'warning');
      openCheckoutModal();
    }
  }

  // Immersive focus overlays
  let quoteTimer = null;
  function openFocusOverlay() {
    if (!state.activeSubject) {
      showToast('Select a subject first!', 'warning');
      return;
    }
    const dialog = document.getElementById('focus-dialog');
    if (dialog) {
      dialog.showModal();
      
      // Update button state based on timer
      const focusPauseBtn = document.getElementById('btn-focus-pause');
      if (state.timerRunning) {
        focusPauseBtn.textContent = 'Pause';
      } else {
        focusPauseBtn.textContent = 'Start Focus';
      }
      
      // Quote rotator
      rotateQuote();
      quoteTimer = setInterval(rotateQuote, 30000);
    }
  }

  function closeFocusOverlay() {
    const dialog = document.getElementById('focus-dialog');
    if (dialog) dialog.close();
    clearInterval(quoteTimer);
  }

  function rotateQuote() {
    const quoteEl = document.getElementById('focus-quote');
    if (quoteEl) {
      const idx = Math.floor(Math.random() * STUDY_QUOTES.length);
      quoteEl.textContent = STUDY_QUOTES[idx];
    }
  }

  // Reels Canvas share
  function openReelsModal() {
    renderReelStoryCard();
    const modal = document.getElementById('reel-modal');
    if (modal) modal.showModal();
  }

  function closeReelsModal() {
    const modal = document.getElementById('reel-modal');
    if (modal) modal.close();
  }

  // PDF report downloader simulation (Pro only)
  function downloadWeeklyReport() {
    if (state.profile.subscription_tier !== 'pro') {
      showToast('Weekly Reports is a Pro feature!', 'warning');
      openUpgradeModal();
      return;
    }

    const consistency = getWeeklyConsistencyData();
    const totalWeeklyMins = getWeeklyTotalMinutes();
    
    // Generate simple text-based report
    let report = `=================================================\n`;
    report += `          STUDYTRACK PRO WEEKLY REPORT           \n`;
    report += `=================================================\n`;
    report += `Report Date: ${new Date().toLocaleDateString()}\n`;
    report += `Device ID: ${state.deviceId}\n`;
    report += `Exam Focus Track: ${state.profile.exam}\n`;
    report += `Subscription Tier: PRO ACTIVE 👑\n`;
    report += `-------------------------------------------------\n\n`;
    report += `1. METRICS OVERVIEW\n`;
    report += `Total Study Hours this week: ${(totalWeeklyMins / 60).toFixed(1)} hours\n`;
    report += `Daily Focus Average: ${(totalWeeklyMins / 420).toFixed(1)} hours/day\n`;
    report += `Current Streak: ${state.profile.streak_count} Days\n\n`;
    report += `2. DAILY EFFICIENCY BREAKDOWN\n`;
    consistency.forEach(c => {
      report += ` - ${c.dayName} (${c.dateStr}): ${(c.mins / 60).toFixed(1)} hours\n`;
    });
    report += `\n`;
    report += `3. SUBJECT-WISE BREAKDOWN\n`;
    
    const subjectMap = {};
    state.subjects.forEach(s => subjectMap[s.id] = { name: s.name, mins: 0 });
    state.sessions.forEach(s => {
      if (subjectMap[s.subject_id]) subjectMap[s.subject_id].mins += parseFloat(s.duration_minutes);
    });

    Object.values(subjectMap).forEach(s => {
      report += ` - ${s.name}: ${(s.mins / 60).toFixed(1)} hours (${s.mins.toFixed(0)} mins)\n`;
    });
    report += `\n`;
    report += `4. PREPARATION INSIGHTS & RECOMMENDATIONS\n`;
    if (totalWeeklyMins < 1680) { // < 28 hours (4 hours daily)
      report += ` * Recommendation: Your weekly focus time is below the 4-hour daily target. Try using smaller Pomodoro sessions (e.g. 25 minutes) to build momentum.\n`;
    } else {
      report += ` * Recommendation: Superb job! You've met your study targets. Keep up the consistency and maintain mock test revisions.\n`;
    }
    report += `\n=================================================\n`;
    report += `       Powered by StudyTrack. Stay focused!      \n`;
    report += `=================================================\n`;

    // Download file
    const blob = new Blob([report], { type: 'text/plain;charset=utf-8' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `studytrack-weekly-report-${getLocalDateString(new Date())}.txt`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    showToast('Weekly report downloaded successfully.');
  }

  // --- LOADER & TOAST EFFECTS ---

  function showSpinner(show) {
    const spinner = document.getElementById('loading-spinner');
    if (spinner) {
      if (show) spinner.classList.add('show');
      else spinner.classList.remove('show');
    }
  }

  function showToast(message, type = 'success') {
    const toast = document.getElementById('toast-notify');
    const toastMsg = document.getElementById('toast-message');
    
    if (!toast || !toastMsg) return;

    toastMsg.textContent = message;
    
    // Set border accent color based on toast type
    if (type === 'warning') {
      toast.style.borderColor = 'var(--color-danger)';
    } else {
      toast.style.borderColor = 'var(--color-primary-light)';
    }

    toast.classList.add('show');
    
    setTimeout(() => {
      toast.classList.remove('show');
    }, 3000);
  }

  // --- CONTROLLER BINDINGS & INIT ---

  function setupEventListeners() {
    // 1. Exam scope changes
    document.getElementById('exam-select').addEventListener('change', (e) => {
      dbUpdateExam(e.target.value);
    });

    // 2. Timer control bindings
    document.getElementById('mode-stopwatch').addEventListener('click', () => switchTimerMode('stopwatch'));
    document.getElementById('mode-pomodoro').addEventListener('click', () => switchTimerMode('pomodoro'));

    document.getElementById('btn-timer-start').addEventListener('click', startTimer);
    document.getElementById('btn-timer-pause').addEventListener('click', pauseTimer);
    document.getElementById('btn-timer-log').addEventListener('click', stopAndLogTimer);

    // Pomodoro duration presets
    document.querySelectorAll('#pomo-controls .dur-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        if (state.timerRunning) return;
        
        // Remove active class from presets
        document.querySelectorAll('#pomo-controls .dur-btn').forEach(b => b.classList.remove('active'));
        
        if (e.target.id === 'custom-duration-btn') {
          const val = prompt('Enter focus duration in minutes (e.g. 50):', '25');
          const mins = parseInt(val);
          if (mins && mins > 0) {
            state.pomodoroDuration = mins * 60;
            e.target.classList.add('active');
            e.target.textContent = `${mins}m`;
          } else {
            document.querySelector('#pomo-controls .dur-btn[data-minutes="25"]').classList.add('active');
            state.pomodoroDuration = 25 * 60;
          }
        } else {
          e.target.classList.add('active');
          const mins = parseInt(e.target.dataset.minutes);
          state.pomodoroDuration = mins * 60;
        }

        state.pomodoroRemaining = state.pomodoroDuration;
        updateTimerDisplay(state.pomodoroDuration);
        setTimerRingOffset(1);
      });
    });

    // 3. Immersive Overlay
    document.getElementById('btn-fullscreen-focus').addEventListener('click', openFocusOverlay);
    document.getElementById('btn-exit-focus').addEventListener('click', closeFocusOverlay);

    // Focus Overlay buttons sync
    document.getElementById('btn-focus-pause').addEventListener('click', () => {
      if (state.timerRunning) {
        pauseTimer();
        document.getElementById('btn-focus-pause').textContent = 'Start Focus';
      } else {
        startTimer();
        document.getElementById('btn-focus-pause').textContent = 'Pause';
      }
    });
    
    document.getElementById('btn-focus-log').addEventListener('click', () => {
      stopAndLogTimer();
    });

    // 4. Add Subject Form
    document.getElementById('add-subject-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const nameInp = document.getElementById('new-subject-name');
      const colorInp = document.getElementById('new-subject-color');
      
      const name = nameInp.value.trim();
      const color = colorInp.value;
      
      if (name) {
        dbAddSubject(name, color).then(success => {
          if (success) {
            nameInp.value = '';
          }
        });
      }
    });

    // 5. Subscription Upgrades
    document.getElementById('tier-toggle-btn').addEventListener('click', () => {
      if (state.profile.subscription_tier === 'free') {
        openUpgradeModal();
      } else {
        showToast('You are on the Pro premium tier! Unlimited access enabled. 👑');
      }
    });

    document.getElementById('btn-close-upgrade').addEventListener('click', closeUpgradeModal);
    document.getElementById('btn-go-checkout').addEventListener('click', launchRazorpayCheckout);
    document.getElementById('btn-cancel-checkout').addEventListener('click', closeCheckoutModal);

    document.getElementById('checkout-form').addEventListener('submit', (e) => {
      e.preventDefault();
      closeCheckoutModal();
      dbUpgradeToPro();
    });

    // 6. Reels Share dialog & Report Download
    document.getElementById('btn-generate-reel').addEventListener('click', openReelsModal);
    document.getElementById('btn-close-reel').addEventListener('click', closeReelsModal);
    document.getElementById('btn-download-report').addEventListener('click', downloadWeeklyReport);

    // Clicking streak badge displays helper popup
    document.getElementById('streak-trigger').addEventListener('click', () => {
      const studied = (getMinutesStudiedToday() / 60).toFixed(1);
      showToast(`🔥 Streak: ${state.profile.streak_count} Days. Studied ${studied}h today. Daily target: 4.0h.`);
    });
  }

  // Start Application
  function init() {
    state.deviceId = getOrCreateDeviceId();
    
    // Bind click events
    setupEventListeners();
    
    // Perform initial synchronization
    syncWithSupabase();
  }

  // Start initialization on DOM load
  window.addEventListener('DOMContentLoaded', init);

})();
