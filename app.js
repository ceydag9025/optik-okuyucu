import { OpticalScanner } from './scanner.js';

const $ = (id) => document.getElementById(id);
const STORAGE = { students:'optik_students_v1', own:'optik_own_student_v1', key:'optik_answer_key_v1', results:'optik_results_v1', three:'optik_three_step_v1' };
const INITIAL_STUDENTS = [
  { number:'234442001', name:'Halil Arslan' },
  { number:'234442003', name:'Elif Karaca' },
  { number:'234442006', name:'Mert Yıldırım' },
  { number:'234442007', name:'Zeynep Aydın' },
  { number:'234442011', name:'Kerem Demir' }
];

function load(key, fallback) {
  try { const value = localStorage.getItem(key); return value ? JSON.parse(value) : fallback; }
  catch { return fallback; }
}
function save(key, value) { localStorage.setItem(key, JSON.stringify(value)); }
let students = load(STORAGE.students, INITIAL_STUDENTS);
let ownStudent = load(STORAGE.own, null);
let answerKey = load(STORAGE.key, null);
let results = load(STORAGE.results, []);
let scanner = null;
let scanTarget = 'key';
let scanSamples = [];
let nextSampleAt = 0;
let pendingStudentData = null;
let orientationUntil = 0;
let toastTimer = null;

const cameraPanel = document.querySelector('.camera-panel');
const keyTab = $('keyTab');
const scanTab = $('scanTab');
const cameraVideo = $('cameraVideo');
const threeToggle = $('threeStepToggle');

function showToast(message, type = 'success', duration = 2600) {
  const el = $('toast');
  el.textContent = message;
  const cls = type === 'error' ? 'error' : type === 'ok' ? 'ok' : '';
  el.className = `toast show${cls ? ` ${cls}` : ''}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), duration);
}

function setStatus(message, type = 'normal') {
  if (type === 'orientation') orientationUntil = Date.now() + 2000;
  if (type !== 'orientation' && Date.now() < orientationUntil) return;
  $('scanStatusText').textContent = message;
  $('scanStatusDot').className = `status-dot${type === 'ok' ? ' good' : type === 'error' ? ' bad' : ''}`;
}

function moveCameraPanel(tab) {
  if (tab === 'key') {
    keyTab.insertBefore(cameraPanel, keyTab.querySelector('.settings-panel'));
    cameraPanel.hidden = false;
  } else if (tab === 'scan') {
    scanTab.insertBefore(cameraPanel, $('noKeyWarning'));
    cameraPanel.hidden = false;
  } else {
    cameraPanel.hidden = true;
  }
}

function activateTab(name) {
  document.querySelectorAll('.tab').forEach(button => button.classList.toggle('active', button.dataset.tab === name));
  document.querySelectorAll('.tab-panel').forEach(panel => panel.classList.toggle('active', panel.id === `${name}Tab`));
  document.body.dataset.tab = name;
  moveCameraPanel(name);
  if (name === 'scan') {
    $('noKeyWarning').hidden = !!answerKey;
    $('scanVerificationMode').textContent = threeToggle.checked ? '3 görüntü' : '1 görüntü';
    if (!answerKey) $('keyMissingDialog').showModal();
  }
  if (name === 'results') renderResults();
}

document.querySelectorAll('.tab').forEach(button => button.addEventListener('click', () => activateTab(button.dataset.tab)));
$('goToKeyButton').addEventListener('click', () => activateTab('key'));
$('closeKeyMissing').addEventListener('click', () => { $('keyMissingDialog').close(); activateTab('key'); });

function renderKey() {
  if (!answerKey) {
    $('keyState').textContent = 'Henüz kaydedilmedi';
    $('keyState').className = 'state-pill muted-pill';
    $('keySummary').textContent = 'Henüz cevap anahtarı yok.';
    $('keyPreview').hidden = true;
    $('keyPreview').innerHTML = '';
    $('deleteKeyButton').disabled = true;
    return;
  }
  $('keyState').textContent = 'Kaydedildi';
  $('keyState').className = 'state-pill';
  $('keySummary').textContent = `${answerKey.answers.length} soruluk anahtar cihazda saklanıyor.`;
  $('keyPreview').hidden = false;
  $('keyPreview').innerHTML = answerKey.answers.map((answer, index) => `<span class="key-answer"><small>${index + 1}</small><b>${LETTERS[answer] ?? '–'}</b></span>`).join('');
  $('deleteKeyButton').disabled = false;
}

function updateButtons() {
  $('exportCsvButton').disabled = results.length === 0;
  $('deleteResultsButton').disabled = results.length === 0;
  $('resultCount').textContent = `${results.length} kayıt`;
}

function validateAnswerKey(data) {
  if (data.studentNumber !== '000000000') return 'Cevap anahtarının öğrenci numarası 000000000 olmalı.';
  const marks = data.answers;
  if (!Array.isArray(marks) || marks.length !== 25) return '25 sorunun tamamı okunamadı.';
  if (marks.some(row => row.length > 1)) return 'Cevap anahtarında bir soruda birden fazla seçenek işaretli. Her soruda tek cevap olmalı.';
  const lastAnswered = marks.reduce((last,row,i)=>row.length===1?i:last,-1);
  if (lastAnswered < 0) return 'Cevap anahtarında en az bir cevap bulunmalı.';
  for(let i=0;i<=lastAnswered;i++) if(marks[i].length!==1) return 'Anahtar cevapları ilk sorudan başlayarak kesintisiz doldurulmalı; boş sorular en sonda olmalı.';
  return null;
}

function scoreStudent(data, studentName) {
  const keyAnswers = answerKey.answers;
  const details = keyAnswers.map((correct,index) => {
    const selected = data.answers[index] || [];
    if (selected.length === 0) return { question:index+1, selected:[], correct, type:'blank' };
    if (selected.length > 1) return { question:index+1, selected, correct, type:'duplicate' };
    return { question:index+1, selected, correct, type:selected[0]===correct ? 'correct' : 'wrong' };
  });
  const count = type => details.filter(item=>item.type===type).length;
  const correctCount = count('correct');
  const wrongCount = count('wrong') + count('duplicate');
  const blankCount = count('blank');
  return {
    id: crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`,
    studentNumber:data.studentNumber,
    studentName,
    score:Math.round((correctCount/keyAnswers.length)*10000)/100,
    correctCount, wrongCount, blankCount, duplicateCount:count('duplicate'),
    questionCount:keyAnswers.length,
    details,
    date:new Date().toISOString()
  };
}

function sameReading(a,b) {
  return a.studentNumber === b.studentNumber && JSON.stringify(a.answers) === JSON.stringify(b.answers);
}

function handleReading(data) {
  if (data.invalid) {
    scanSamples = [];
    $('verificationProgress').hidden = true;
    setStatus(data.invalid,'error');
    return;
  }
  const now = Date.now();
  if (now < nextSampleAt) return;
  nextSampleAt = now + 850;
  scanSamples.push(data);
  const required = threeToggle.checked ? 3 : 1;
  if (scanSamples.length < required) {
    const stage = scanSamples.length;
    $('verificationProgress').hidden = false;
    $('verificationText').textContent = `${stage}/${required}`;
    $('verificationProgress').querySelector('.verify-check').textContent = '✓';
    setTimeout(() => { if (scanSamples.length === stage) $('verificationProgress').hidden = true; }, 1000);
    setStatus(`${stage}/${required} doğrulama görüntüsü alındı…`,'ok');
    return;
  }
  const first = scanSamples[0];
  const consistent = scanSamples.every(sample=>sameReading(first,sample));
  scanSamples = [];
  $('verificationProgress').hidden = true;
  if (!consistent) {
    setStatus('Okumalar aynı değil. Üç aşamalı doğrulama yeniden başlatıldı.','error');
    showToast('Okumalar eşleşmedi. Formu sabit tutup tekrar dene.','error',3200);
    return;
  }
  if (scanTarget === 'key') finishKey(first);
  else finishStudent(first);
}

function finishKey(data) {
  scanner?.stop();
  const error = validateAnswerKey(data);
  if (error) { setStatus(error,'error'); showToast(error,'error',4000); return; }
  const lastAnswered = data.answers.reduce((last, row, index) => row.length === 1 ? index : last, -1);
  answerKey = { answers:data.answers.slice(0, lastAnswered + 1).map(row => row[0]), savedAt:new Date().toISOString() };
  save(STORAGE.key,answerKey);
  renderKey();
  setStatus('Cevap anahtarı başarıyla kaydedildi.','ok');
  showToast('Cevap anahtarı kaydedildi.', 'ok');
  activateTab('key');
}

function finishStudent(data) {
  scanner?.stop();
  if (!answerKey) { $('keyMissingDialog').showModal(); return; }
  if (data.studentNumber === '000000000') { setStatus('Bu numara yalnızca cevap anahtarı için kullanılabilir.','error'); return; }
  let student = students.find(item=>item.number===data.studentNumber);
  if (student) {
    saveStudentResult(data,student.name);
    return;
  }
  pendingStudentData = data;
  $('unknownNumberText').textContent = `Öğrenci numarası: ${data.studentNumber}`;
  $('manualStudentName').value = '';
  $('nameDialog').showModal();
}

function saveStudentResult(data,name) {
  const result = scoreStudent(data,name);
  results.unshift(result);
  save(STORAGE.results,results);
  $('latestResult').hidden = false;
  $('latestResult').innerHTML = `<div class="result-head"><div><strong>${escapeHtml(name)}</strong><small>${data.studentNumber}</small></div><span class="score">${result.score.toLocaleString('tr-TR')} puan</span></div><div class="stat-row"><span class="stat">Doğru: ${result.correctCount}</span><span class="stat">Yanlış: ${result.wrongCount}</span><span class="stat">Boş: ${result.blankCount}</span></div><p class="muted">Ayrıntılı kart Sonuçlar sekmesine kaydedildi.</p>`;
  renderResults();
  activateTab('scan');
  setStatus('Öğrenci formu değerlendirildi ve kaydedildi.','ok');
  showToast(`${name}: ${result.score.toLocaleString('tr-TR')} puan`, 'ok');
}

$('nameForm').addEventListener('submit',event=>{
  event.preventDefault();
  const name = $('manualStudentName').value.trim();
  if (!name || !pendingStudentData) return;
  students.push({ number:pendingStudentData.studentNumber, name });
  save(STORAGE.students,students);
  const data = pendingStudentData;
  pendingStudentData = null;
  $('nameDialog').close();
  saveStudentResult(data,name);
});
$('cancelNameButton').addEventListener('click',()=>{pendingStudentData=null;$('nameDialog').close();});

function escapeHtml(value) { return String(value).replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch])); }
const LETTERS = ['A','B','C','D','E'];
function renderResults() {
  updateButtons();
  $('emptyResults').hidden = results.length>0;
  $('resultsList').innerHTML = results.map(result=>{
    const chips = result.details.map(item=>{
      const answer = item.selected.length===0 ? '–' : item.selected.map(n=>LETTERS[n]).join('+');
      const suffix = item.type==='correct' ? '✓' : item.type==='blank' ? 'Boş' : item.type==='duplicate' ? 'Mük.' : '✕';
      return `<span class="answer-chip ${item.type}" title="${item.question}. soru: ${escapeHtml(answer)} / ${suffix}">${item.question}<br>${escapeHtml(answer)}</span>`;
    }).join('');
    const date = new Date(result.date).toLocaleString('tr-TR');
    return `<article class="result-card"><div class="result-head"><div><strong>${escapeHtml(result.studentName || 'İsimsiz öğrenci')}</strong><small>${result.studentNumber} · ${date}</small></div><span class="score">${Number(result.score).toLocaleString('tr-TR')}</span></div><div class="stat-row"><span class="stat">Doğru: ${result.correctCount}</span><span class="stat">Yanlış: ${result.wrongCount}</span><span class="stat">Boş: ${result.blankCount}</span><span class="stat">Mükerrer: ${result.duplicateCount}</span></div><div class="answer-grid">${chips}</div></article>`;
  }).join('');
}

function csvCell(value) { return `"${String(value ?? '').replace(/"/g,'""')}"`; }
$('exportCsvButton').addEventListener('click',()=>{
  if (!results.length) return;
  const headers = ['Öğrenci No','Ad Soyad','Puan','Doğru','Yanlış','Boş','Mükerrer','Tarih','Soru Detayları'];
  const rows = results.map(r=>[
    r.studentNumber,r.studentName,r.score,r.correctCount,r.wrongCount,r.blankCount,r.duplicateCount,
    new Date(r.date).toLocaleString('tr-TR'),
    r.details.map(d=>`${d.question}:${d.selected.length?d.selected.map(n=>LETTERS[n]).join('+'):'Boş'} (${d.type})`).join(' | ')
  ]);
  const csv = '\ufeff' + [headers,...rows].map(row=>row.map(csvCell).join(';')).join('\r\n');
  const blob = new Blob([csv],{type:'text/csv;charset=utf-8;'});
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a'); link.href=url; link.download=`optik-sonuclari-${new Date().toISOString().slice(0,10)}.csv`;
  document.body.appendChild(link);link.click();link.remove();URL.revokeObjectURL(url);
});

$('deleteResultsButton').addEventListener('click',()=>{
  if (!confirm('Bütün öğrenci sonuçları silinsin mi? Kaydedilmiş cevap anahtarı korunacaktır.')) return;
  results=[];save(STORAGE.results,results);renderResults();showToast('Öğrenci sonuçları silindi.');
});
$('deleteKeyButton').addEventListener('click',()=>{
  if (!confirm('Cevap anahtarı silinsin mi? Yeniden okutman gerekecek.')) return;
  answerKey=null;localStorage.removeItem(STORAGE.key);renderKey();showToast('Cevap anahtarı silindi.');
});

function startScanner(target) {
  if (target === 'student' && !answerKey) { $('keyMissingDialog').showModal(); return; }
  scanTarget = target;
  scanSamples=[];nextSampleAt=0;
  if (scanner) scanner.stop();
  scanner = new OpticalScanner(cameraVideo,$('workCanvas'),{
    onStarted: torchSupported=>{
      $('cameraStart').disabled=true;$('cameraStop').disabled=false;$('torchButton').disabled=!torchSupported;
      document.querySelector('.camera-frame').classList.add('live');$('cameraPlaceholder').hidden=true;
      setStatus('Kamera açık. Standart formu otomatik arıyorum…');
      if (!torchSupported) showToast('Bu cihazda fener kontrolü desteklenmiyor.','error',3000);
    },
    onStopped:()=>{
      $('cameraStart').disabled=false;$('cameraStop').disabled=true;$('torchButton').disabled=true;
      $('cameraPlaceholder').hidden=false;document.querySelector('.camera-frame').classList.remove('live');
      $('verificationProgress').hidden=true;setStatus('Kamera kapalı.');
    },
    onStatus:(message,type)=>{
      if (type === 'orientation' || type === 'error') {
        scanSamples = [];
        $('verificationProgress').hidden = true;
      }
      setStatus(message,type==='orientation'?'orientation':type==='error'?'error':'normal');
    },
    onReading:handleReading
  });
  scanner.start().catch(error=>{setStatus(error.message,'error');showToast(error.message,'error',4500);});
}
$('cameraStart').addEventListener('click',()=>startScanner(document.body.dataset.tab==='scan'?'student':'key'));
$('cameraStop').addEventListener('click',()=>scanner?.stop());
$('torchButton').addEventListener('click',async()=>{
  try { const on=await scanner.toggleTorch();$('torchButton').textContent=on?'☀':'☼';showToast(on?'Fener açıldı.':'Fener kapatıldı.'); }
  catch(error){showToast(error.message,'error');}
});
threeToggle.checked = load(STORAGE.three,true);
threeToggle.addEventListener('change',()=>{
  save(STORAGE.three,threeToggle.checked);
  $('scanVerificationMode').textContent=threeToggle.checked?'3 görüntü':'1 görüntü';
  scanSamples=[];
  $('verificationProgress').hidden=true;
});

$('setupForm').addEventListener('submit',event=>{
  event.preventDefault();
  const number=$('ownStudentNo').value.trim();const name=$('ownStudentName').value.trim();
  if(!/^\d{9}$/.test(number)||!name){showToast('9 haneli numara ve ad soyad gir.','error');return;}
  if(number==='000000000'){showToast('000000000 yalnızca cevap anahtarı içindir.','error');return;}
  if(students.some(item=>item.number===number&&!ownStudent)){showToast('Bu öğrenci numarası zaten listede.','error');return;}
  ownStudent={number,name};save(STORAGE.own,ownStudent);
  students=students.filter(item=>item.number!==number);students.push({number,name});save(STORAGE.students,students);
  $('setupPanel').hidden=true;showToast('Öğrenci kaydın oluşturuldu.');
});

$('printFormButton').addEventListener('click',()=>{
  try { $('formFrame').contentWindow.focus();$('formFrame').contentWindow.print(); }
  catch { showToast('Önce form.html dosyasını proje klasörüne ekle.','error'); }
});
$('formFrame').addEventListener('error',()=>$('formMissing').hidden=false);
fetch('./form.html',{method:'HEAD',cache:'no-store'}).then(response=>{if(!response.ok)$('formMissing').hidden=false;}).catch(()=>$('formMissing').hidden=false);
$('formFrame').addEventListener('load',()=>{
  try { const doc=$('formFrame').contentDocument; if(!doc || !doc.body || !doc.body.innerText.trim()) $('formMissing').hidden=false; }
  catch { $('formMissing').hidden=false; }
});

function initialize() {
  $('connectionState').textContent=navigator.onLine?'Hazır':'Çevrimdışı';
  window.addEventListener('online',()=>$('connectionState').textContent='Hazır');
  window.addEventListener('offline',()=>$('connectionState').textContent='Çevrimdışı');
  if(!ownStudent){$('setupPanel').hidden=false;}
  renderKey();renderResults();
  if('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(()=>{});
}
initialize();
