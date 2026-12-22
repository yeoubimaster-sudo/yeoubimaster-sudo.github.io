(() => {
  const el = id => document.getElementById(id);
  const english = !/^ko/i.test(navigator.language || 'ko');
  const t = (ko, en) => english ? en : ko;
  document.documentElement.lang = t('ko', 'en');
  document.title = t('보는날씨 친구 초대', 'Bonun Weather invitation');
  el('brand').textContent = t('보는날씨', 'Bonun Weather');
  el('install').textContent = t('처음이신가요?', 'New to Bonun Weather?');
  el('terms').textContent = t('추천인은 한국 시간 기준 매월 5명까지 보상을 받을 수 있어요.',
    'You can earn rewards for up to 5 friends per month, based on Korean time.');
  if (english) el('ios').href = 'https://apps.apple.com/app/id6762339060';
  const values = new URLSearchParams(location.search).getAll('code');
  if (values.length !== 1 || !/^[0-9a-f]{12}$/i.test(values[0])) {
    el('title').textContent = t('추천 코드를 확인해 주세요', 'Check your invitation code');
    el('instructions').textContent = t('친구가 보낸 초대 링크를 다시 열거나 메시지의 12자리 코드를 직접 입력해 주세요.',
      'Reopen the original link or enter the 12-character code from your message.');
    el('after').textContent = t('가입 후 첫 질문 전에 전체 → Plus → 친구 추천에서 등록하세요.', 'After signing up, go to All → Plus → Invite a friend before your first question.');
    return;
  }
  const code = values[0].toUpperCase();
  el('title').textContent = t('두 사람 모두 AI 질문 5회씩', '5 extra AI questions each');
  el('instructions').textContent = t('새로 가입한 분은 첫 질문 전에 앱에서 ‘코드 등록’을 눌러 주세요. 첫 AI 답변을 받으면 두 분 모두 보상을 받아요.',
    'New here? Tap “Apply code” in the app before your first question. You both get the bonus when you receive your first AI answer.');
  el('after').textContent = t('앱을 설치하고 가입한 뒤 이 링크를 다시 열어 주세요.',
    'Install the app, sign up, then reopen this link.');
  el('label').textContent = t('추천 코드', 'Invitation code');
  el('code').textContent = code;
  el('copy').textContent = t('복사', 'Copy');
  const manual = t('전체 → Plus → 친구 추천에서 코드를 등록하세요.', 'Enter the code in All → Plus → Invite a friend.');
  el('copy').onclick = async () => {
    try {
      await navigator.clipboard.writeText(code);
      el('help').textContent = t('복사했어요. ', 'Copied. ') + manual;
    } catch {
      el('help').textContent = t('코드를 길게 눌러 복사하세요. ', 'Press and hold the code to copy it. ') + manual;
    }
  };
  el('open').textContent = t('앱에서 초대 열기', 'Open invitation in app');
  el('open').href = 'horizon://horizon.com/invite?code=' + code;
  el('open').onclick = () => {
    el('help').textContent = t('초대 화면이 열리지 않으면 코드를 복사해 주세요. ', 'If the invitation does not open, copy the code. ') + manual;
  };
  el('invitation').hidden = false;
})();
