/* 컬렉사 거래소 (실제 버전)
   - 데이터: Supabase (매물·회원·신고·거래 완료 신고, 사진 저장소)
   - 권한은 서버 규칙(RLS·트리거)이 지킨다. 화면의 막기는 안내용이다. */
(function () {
  'use strict';

  const SUPABASE_URL = 'https://tozvwefwkjapnkxzlwcp.supabase.co';
  const SUPABASE_KEY = 'sb_publishable_80_YmZiV2P6MEFCzFda8Bw_vFNzNQcG'; // 공개용 키 (브라우저에 두는 용도)
  const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);

  const MIN_PHOTOS = 5;
  const MAX_PHOTOS = 10;
  const PREMIUM_SLOTS = 16;
  const BUMP_HOURS = 24;

  // ---------- 도우미 ----------
  const $ = (s, r = document) => r.querySelector(s);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const won = (m) => (m == null || m === '' || isNaN(m)) ? '-' : Number(m).toLocaleString('ko-KR') + '만원';
  const pct = (price, retail) => (!retail || !price) ? null : Math.round((price / retail - 1) * 1000) / 10;
  const pctTxt = (p) => p == null ? '-' : `${p >= 0 ? '+' : ''}${p}%`;
  const pctHtml = (p, short) => p == null ? '<span class="note">리테일 정보 없음</span>'
    : `<span class="pct ${p >= 0 ? 'up' : 'down'}">${short ? '' : '리테일 대비 '}${pctTxt(p)}</span>`;
  const ago = (t) => {
    const s = (Date.now() - t) / 1000;
    if (s < 3600) return Math.max(1, Math.round(s / 60)) + '분 전';
    if (s < 86400) return Math.round(s / 3600) + '시간 전';
    return Math.round(s / 86400) + '일 전';
  };
  function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('show'), 2800); }
  const hasKo = (t) => /[\uac00-\ud7a3]/.test(t || '');
  const errMsg = (e) => {
    const m = (e && (e.message || e.error_description)) || String(e || '');
    if (/Invalid login credentials/i.test(m)) return '이메일 또는 비밀번호가 맞지 않아요';
    if (/Email not confirmed/i.test(m)) return '메일함에서 가입 확인 메일의 링크를 먼저 눌러 주세요';
    if (/already registered|already been registered/i.test(m)) return '이미 가입한 이메일이에요';
    if (/rate limit|too many/i.test(m)) return '잠시 뒤에 다시 시도해 주세요 (요청이 많아요)';
    if (/Password should|weak password/i.test(m)) return '비밀번호가 너무 쉬워요. 8자 이상, 영문과 숫자를 섞어 주세요';
    if (/Database error saving new user|duplicate key|profiles_nick/i.test(m)) return '가입 중 문제가 생겼어요. 닉네임을 바꿔 다시 시도해 주세요';
    if (/mime|file size|Payload too large|exceeded the maximum/i.test(m)) return '사진은 5MB 이하의 jpg·png 파일만 올릴 수 있어요';
    if (/row-level security|permission denied/i.test(m)) return '이 작업을 할 권한이 없어요';
    if (/Failed to fetch|NetworkError|network/i.test(m)) return '인터넷 연결을 확인하고 다시 시도해 주세요';
    if (hasKo(m)) return m;   // 서버 규칙이 보낸 한국어 안내
    console.warn('오류 원문:', m);
    return '문제가 생겼어요. 잠시 뒤 다시 시도해 주세요';
  };
  const findRef = (ref) => {
    const q = String(ref || '').trim().toUpperCase();
    for (const b of window.CATALOG) for (const m of (b.models || [])) for (const r of (m.refs || []))
      if (r.ref.toUpperCase() === q) return { brand: b.brand, model: m.name, ref: r.ref, retail: r.retail };
    return null;
  };
  const normRef = (ref) => { const h = findRef(ref); return h ? h.ref : String(ref || '').trim().toUpperCase(); };
  const isPartner = (u) => !!u && u.type === '협력사' && u.verified;
  const isBuy = (l) => l.kind === 'buy';
  const statusLabel = (l) => isBuy(l) ? ({ '판매중': '구매중', '예약중': '협의중', '판매완료': '구매완료' }[l.status]) : l.status;
  const effPrice = (l) => (l.status === '판매완료' && l.soldPrice) ? l.soldPrice : l.price;
  const median = (a) => { const s = a.filter(x => x > 0).sort((x, y) => x - y); if (!s.length) return null; const m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2); };
  const ms = (t) => t ? new Date(t).getTime() : null;

  // ---------- 데이터 ----------
  const MATS = ['스틸', '콤비', '금통', '화이트골드', '플래티넘'];
  const BANDS = ['가죽', '스틸', '콤비', '금통', '화이트골드', '플래티넘', '러버·기타'];
  const S = { user: null, profile: null, profiles: new Map(), listings: [], trades: [], loadedAt: 0 };
  const fromRow = (r) => ({
    id: r.id, kind: r.kind, sellerId: r.seller_id, brand: r.brand, model: r.model, ref: r.ref, year: r.year,
    retail: r.retail, price: r.price, caseMat: r.case_mat || '', band: r.band || '', box: r.box, papers: r.papers, condition: r.condition, polished: r.polished,
    service: r.service, trade: r.trade || [], region: r.region, contact: r.contact, desc: r.description,
    photos: r.photos || [], status: r.status, premium: r.premium, hidden: r.hidden, deleted: r.deleted,
    soldPrice: r.sold_price, soldAt: ms(r.sold_at), createdAt: ms(r.created_at), bumpedAt: ms(r.bumped_at)
  });
  const toRow = (d) => ({
    kind: d.kind, brand: d.brand, model: d.model, ref: d.ref, year: d.year, retail: d.retail, price: d.price,
    case_mat: d.caseMat || null, band: d.band || null,
    box: d.box, papers: d.papers, condition: d.condition, polished: d.polished, service: d.service, trade: d.trade,
    region: d.region, contact: d.contact, description: d.desc, photos: d.photos
  });
  async function loadSession() {
    const { data } = await sb.auth.getSession();
    S.user = data.session ? data.session.user : null;
    S.profile = null;
    if (S.user) {
      const { data: p } = await sb.rpc('my_profile');
      S.profile = (p && p[0]) || null;
    }
  }
  async function loadAll(force) {
    if (!force && Date.now() - S.loadedAt < 15000) return;
    const [l, p, t] = await Promise.all([
      sb.from('listings').select('*').order('bumped_at', { ascending: false }).limit(2000),
      sb.from('profiles').select('id,nick,type,verified,biz_name').limit(5000),
      sb.from('trades').select('*').limit(5000)
    ]);
    if (l.error) throw l.error; if (p.error) throw p.error; if (t.error) throw t.error;
    S.listings = (l.data || []).map(fromRow);
    S.profiles = new Map((p.data || []).map(x => [x.id, x]));
    S.trades = t.data || [];
    S.loadedAt = Date.now();
  }
  const listings = () => S.listings.filter(l => !l.deleted && (!l.hidden || (S.user && l.sellerId === S.user.id)));
  const seller = (l) => S.profiles.get(l.sellerId) || { nick: '알 수 없음', type: '개인' };
  const me = () => S.profile;
  const isAdmin = () => !!(S.profile && S.profile.is_admin);

  // ---------- 필터 ----------
  const THIS_YEAR = new Date().getFullYear();
  const YEAR_BTNS = [...Array.from({ length: 7 }, (_, i) => String(THIS_YEAR - i)), 'old'];
  const yearLabel = (y) => y === 'old' ? `${THIS_YEAR - 7}년 이전` : `${y}년`;
  const COMP_BTNS = [['full', '풀구성 (박스+보증서)'], ['papers', '보증서만'], ['box', '박스만'], ['none', '단품']];
  const compOf = (l) => l.box && l.papers ? 'full' : l.papers ? 'papers' : l.box ? 'box' : 'none';
  const yearKey = (l) => { const y = parseInt(String(l.year).slice(0, 4), 10); return y >= THIS_YEAR - 6 ? String(y) : 'old'; };
  const F = { kind: 'sell', mq: '', brands: new Set(), years: new Set(), comps: new Set(), mats: new Set(), bands: new Set(), pMin: '', pMax: '', cond: '', seller: '전체', status: '판매중', sort: 'recent', open: false };
  function inScope(l) {
    if ((F.kind === 'buy') !== isBuy(l)) return false;
    if (F.status === '판매중' && l.status === '판매완료') return false;
    if (F.status === '판매완료' && l.status !== '판매완료') return false;
    return true;
  }
  function applyFilters(all, skip) {
    const q = F.mq.trim().toLowerCase().replace(/\s+/g, ' ');
    return all.filter(l => {
      if (!inScope(l)) return false;
      if (skip !== 'brand' && F.brands.size && !F.brands.has(l.brand)) return false;
      if (skip !== 'year' && F.years.size && !F.years.has(yearKey(l))) return false;
      if (skip !== 'comp' && F.comps.size && !F.comps.has(compOf(l))) return false;
      if (skip !== 'mat' && F.mats.size && !(F.mats.has(l.caseMat) || (isBuy(l) && l.caseMat === '상관없음'))) return false;
      if (skip !== 'band' && F.bands.size && !(F.bands.has(l.band) || (isBuy(l) && l.band === '상관없음'))) return false;
      const pr = effPrice(l);
      if (F.pMin !== '' && pr < Number(F.pMin)) return false;
      if (F.pMax !== '' && pr > Number(F.pMax)) return false;
      if (F.cond !== '' && l.condition < Number(F.cond)) return false;
      if (F.seller !== '전체') {
        const partner = isPartner(seller(l));
        if (F.seller === '협력사' && !partner) return false;
        if (F.seller === '개인' && partner) return false;
      }
      if (q) {
        const en = (window.CATALOG.find(b => b.brand === l.brand) || {}).en || '';
        const hay = [l.brand, en, l.model, l.ref, l.desc].join(' ').toLowerCase();
        const hayNs = hay.replace(/[\s\-./]/g, '');
        if (!q.split(' ').every(w => hay.includes(w) || hayNs.includes(w.replace(/[\s\-./]/g, '')))) return false;
      }
      return true;
    });
  }
  const SORTS = [['recent', '최신 등록순'], ['yearDesc', '연식 최신순'], ['yearAsc', '연식 오래된순'], ['priceAsc', '낮은 가격순'], ['priceDesc', '높은 가격순'], ['pctAsc', '리테일 대비 낮은순'], ['pctDesc', '리테일 대비 높은순']];
  function sortList(arr) {
    const P = (l) => pct(effPrice(l), l.retail);
    const by = {
      recent: (a, b) => b.bumpedAt - a.bumpedAt,
      yearDesc: (a, b) => String(b.year).localeCompare(String(a.year)) || b.bumpedAt - a.bumpedAt,
      yearAsc: (a, b) => String(a.year).localeCompare(String(b.year)) || b.bumpedAt - a.bumpedAt,
      priceAsc: (a, b) => effPrice(a) - effPrice(b),
      priceDesc: (a, b) => effPrice(b) - effPrice(a),
      pctAsc: (a, b) => (P(a) ?? 1e9) - (P(b) ?? 1e9),
      pctDesc: (a, b) => (P(b) ?? -1e9) - (P(a) ?? -1e9)
    }[F.sort] || ((a, b) => b.bumpedAt - a.bumpedAt);
    return arr.slice().sort(by);
  }

  // 예시 매물: 설명이 [예시 매물]로 시작. 시세 계산에서 빼고 카드에 '예시' 표시
  const SAMPLE_SELLER = '2f48094e-fdf4-4d13-bf76-905789afbd60';
  const isSample = (l) => l.sellerId === SAMPLE_SELLER && String(l.desc || '').startsWith('[예시 매물]');
  // ---------- 카드 ----------
  const matLabel = (l) => {
    const any = (x) => !x || x === '상관없음';
    if (any(l.caseMat) && any(l.band)) return '소재 무관';
    if (l.caseMat === l.band) return l.caseMat;
    const c = any(l.caseMat) ? '케이스 무관' : l.caseMat + ' 케이스';
    const b = any(l.band) ? '줄 무관' : l.band + (l.band === '가죽' || l.band === '러버·기타' ? ' 줄' : ' 브레이슬릿');
    return c + ' · ' + b;
  };
  function card(l) {
    const partner = isPartner(seller(l));
    const tags = [
      isSample(l) ? '<span class="badge b-sample">예시</span>' : '',
      isBuy(l) ? '<span class="badge b-buy">삽니다</span>' : '',
      l.premium && !isBuy(l) && l.status !== '판매완료' ? '<span class="badge b-premium">프리미엄</span>' : '',
      l.status === '예약중' ? `<span class="badge b-rsv">${statusLabel(l)}</span>` : '',
      l.status === '판매완료' ? `<span class="badge b-sold">${statusLabel(l)}</span>` : '',
      l.hidden ? '<span class="badge b-sold">숨김</span>' : ''
    ].join('');
    const pr = effPrice(l);
    return `<a class="card ${l.status === '판매완료' ? 'sold' : ''}" href="#/item/${esc(l.id)}">
      <div class="ph">${l.photos[0] ? `<img src="${esc(l.photos[0])}" alt="${esc(l.brand + ' ' + l.model)}" loading="lazy">` : ''}<div class="tags">${tags}</div></div>
      <div class="bd">
        <div class="bn">${esc(l.brand)}</div>
        <div class="mn">${esc(l.model)}</div>
        <div class="rf">${esc(l.ref)} · ${esc(String(l.year).slice(0, 4))}년${isBuy(l) ? ' 이후' : ''}${l.caseMat ? ' · ' + esc(matLabel(l)) : ''}</div>
        <div class="pr">${isBuy(l) ? '<span class="note">희망가 </span>' : ''}${won(pr)}</div>
        ${pctHtml(pct(pr, l.retail))}
        <div class="meta">${partner ? '<span class="badge b-dealer">인증 협력사</span>' : '<span>개인</span>'}<span>${l.box ? '박스' : '박스 없음'} · ${l.papers ? '보증서' : '보증서 없음'}</span><span>${ago(l.bumpedAt)}</span></div>
      </div></a>`;
  }

  // ---------- 목록 ----------
  // 브랜드 찾기: 한글·영문 어느 쪽으로 쳐도 된다
  const norm = (x) => String(x || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^0-9a-z가-힣]/g, '');
  const brandOf = (q) => { const k = norm(q); if (!k) return null; const C = window.CATALOG;
    return C.find(b => norm(b.brand) === k || norm(b.en) === k) || C.find(b => norm(b.brand).startsWith(k) || norm(b.en).startsWith(k)) || C.find(b => norm(b.brand).includes(k) || norm(b.en).includes(k)) || null; };
  // 버튼으로 보일 브랜드: 인기 16개 + 매물이 있는 브랜드 + 고른 브랜드
  const brandBtns = (all) => {
    const set = new Set(window.CATALOG.filter(b => b.top).slice(0, 16).map(b => b.brand));
    for (const b of F.brands) set.add(b);
    const order = new Map(window.CATALOG.map((b, i) => [b.brand, i]));
    return [...set].sort((a, b) => (order.get(a) ?? 9999) - (order.get(b) ?? 9999));
  };
  function viewList(focusMq) {
    const all = listings().filter(l => !l.hidden);
    const filtered = applyFilters(all);
    const premium = (F.kind === 'sell' && F.status !== '판매완료') ? sortList(filtered.filter(l => l.premium && l.status !== '판매완료')).slice(0, PREMIUM_SLOTS) : [];
    const pIds = new Set(premium.map(l => l.id));
    const normal = sortList(filtered.filter(l => !pIds.has(l.id)));
    const buy = F.kind === 'buy';
    const cnt = (skip, test) => applyFilters(all, skip).filter(test).length;
    const btn = (group, val, label, on, n) => `<button type="button" class="fbtn ${on ? 'on' : ''}" data-g="${group}" data-v="${esc(val)}" aria-pressed="${on}">${esc(label)}${n == null ? '' : `<span class="n">${n}</span>`}</button>`;
    const allBtn = (group, set) => `<button type="button" class="fbtn ${set.size ? '' : 'on'}" data-g="${group}" data-v="" aria-pressed="${!set.size}">전체</button>`;
    $('#app').innerHTML = `
      <section class="hero">
        <div><h1>시계의 진짜 가격, 컬렉터가 만듭니다</h1><p>브랜드·연식·구성품을 누르고, 상세 모델명으로 좁혀 보세요. 지금은 수수료 없이 모든 기능이 무료예요.</p></div>
        <div style="margin-left:auto"><a class="btn gold" href="#/new">매물 올리기</a></div>
      </section>
      <div class="tabs"><button type="button" data-kind="sell" class="${buy ? '' : 'on'}">판매 매물</button><button type="button" data-kind="buy" class="${buy ? 'on' : ''}">삽니다 (매입)</button></div>
      <div class="fpanel">
        <div class="frow"><div class="flab">브랜드</div><div class="fbtns">${allBtn('brand', F.brands)}${brandBtns(all).map(b => btn('brand', b, b, F.brands.has(b), cnt('brand', l => l.brand === b))).join('')}<input id="bq" class="bq" list="allBrands" placeholder="+ 다른 브랜드 (${window.CATALOG.length}개)" autocomplete="off" aria-label="다른 브랜드 찾기"><datalist id="allBrands">${window.CATALOG.map(b => `<option value="${esc(b.brand)}">${b.brand !== b.en ? esc(b.en) : ''}</option>`).join('')}</datalist></div></div>
        <div class="frow"><div class="flab">연식</div><div class="fbtns">${allBtn('year', F.years)}${YEAR_BTNS.map(y => btn('year', y, yearLabel(y), F.years.has(y), cnt('year', l => yearKey(l) === y))).join('')}</div></div>
        <div class="frow"><div class="flab">구성품</div><div class="fbtns">${allBtn('comp', F.comps)}${COMP_BTNS.map(([k, t]) => btn('comp', k, t, F.comps.has(k), cnt('comp', l => compOf(l) === k))).join('')}</div></div>
        <div class="frow"><div class="flab">케이스</div><div class="fbtns">${allBtn('mat', F.mats)}${MATS.map(m => btn('mat', m, m, F.mats.has(m), cnt('mat', l => l.caseMat === m || (isBuy(l) && l.caseMat === '상관없음')))).join('')}</div></div>
        <div class="frow"><div class="flab">브레이슬릿</div><div class="fbtns">${allBtn('band', F.bands)}${BANDS.map(m => btn('band', m, m, F.bands.has(m), cnt('band', l => l.band === m || (isBuy(l) && l.band === '상관없음')))).join('')}</div></div>
        <div class="frow"><div class="flab"><label for="mq">상세 모델</label></div><div class="fbtns" style="flex:1"><input id="mq" class="mq" type="search" value="${esc(F.mq)}" placeholder="모델명·레퍼런스를 치면 바로 좁혀져요 (예: 서브마리너 데이트, 126610, 노틸러스)" autocomplete="off"></div></div>
      </div>
      <div class="layout">
        <aside class="filters ${F.open ? 'open' : ''}" id="filters">
          <h3>${buy ? '구매 상태' : '판매 상태'}</h3>
          ${['판매중', '판매완료', '전체'].map(s => `<label class="chk"><input type="radio" name="st" value="${s}" ${F.status === s ? 'checked' : ''}>${s === '판매중' ? (buy ? '구매중·협의중' : '판매중·예약중') : s === '판매완료' ? (buy ? '구매완료' : '판매완료') : '전체'}</label>`).join('')}
          <h3>${buy ? '희망가' : '가격'} (만원)</h3>
          <div class="range"><input type="number" min="0" id="pMin" placeholder="최소" value="${esc(F.pMin)}" aria-label="최소 가격"><span>~</span><input type="number" min="0" id="pMax" placeholder="최대" value="${esc(F.pMax)}" aria-label="최대 가격"></div>
          <h3>상태 점수</h3>
          <select id="fCond" aria-label="상태 점수"><option value="">전체</option>${[10, 9, 8, 7].map(n => `<option value="${n}" ${String(F.cond) === String(n) ? 'selected' : ''}>${n}점 이상</option>`).join('')}</select>
          <h3>${buy ? '올린 사람' : '판매자'}</h3>
          ${['전체', '개인', '협력사'].map(s => `<label class="chk"><input type="radio" name="sl" value="${s}" ${F.seller === s ? 'checked' : ''}>${s === '협력사' ? '인증 협력사' : s}</label>`).join('')}
          <p style="margin-top:18px"><button class="btn line small" id="clearF" type="button">조건 모두 지우기</button></p>
        </aside>
        <section>
          <div class="bar">
            <button class="btn line small filter-toggle" id="ftoggle" type="button">가격·상태 조건 ${F.open ? '닫기' : '열기'}</button>
            <span class="cnt">${filtered.length}개 ${buy ? '매입 글' : '매물'}</span>
            <label class="note" for="sort" style="margin-left:auto">정렬</label>
            <select id="sort" style="margin-left:0">${SORTS.map(([k, t]) => `<option value="${k}" ${F.sort === k ? 'selected' : ''}>${t}</option>`).join('')}</select>
          </div>
          ${premium.length ? `<div class="premium-box"><div class="sec-title">프리미엄 · 조건에 맞는 프리미엄 매물</div><div class="grid">${premium.map(card).join('')}</div></div>` : ''}
          ${normal.length ? `<div class="grid">${normal.map(card).join('')}</div>` : (premium.length ? '' : `<div class="empty">${all.length ? '조건에 맞는 글이 없어요. 버튼을 몇 개 풀어 보세요.' : '아직 올라온 매물이 없어요. 첫 매물을 올려 보세요.'}</div>`)}
        </section>
      </div>`;
    const rerender = () => viewList();
    document.querySelectorAll('[data-kind]').forEach(b => b.onclick = () => { F.kind = b.dataset.kind; rerender(); });
    const sets = { brand: F.brands, year: F.years, comp: F.comps, mat: F.mats, band: F.bands };
    document.querySelectorAll('.fbtn').forEach(b => b.onclick = () => { const set = sets[b.dataset.g], v = b.dataset.v; if (!v) set.clear(); else set.has(v) ? set.delete(v) : set.add(v); rerender(); });
    $('#mq').oninput = (e) => { F.mq = e.target.value; viewList(true); };
    $('#bq').onchange = (e) => { const b = brandOf(e.target.value); if (b) { F.brands.add(b.brand); rerender(); } else { e.target.value = ''; toast('그 이름의 브랜드를 못 찾았어요. 목록에서 골라 주세요'); } };
    if (focusMq) { const m = $('#mq'); m.focus(); m.setSelectionRange(m.value.length, m.value.length); }
    $('#filters').addEventListener('change', (e) => {
      const t = e.target;
      if (t.name === 'st') F.status = t.value; else if (t.name === 'sl') F.seller = t.value;
      else if (t.id === 'fCond') F.cond = t.value; else if (['pMin', 'pMax'].includes(t.id)) F[t.id] = t.value;
      rerender();
    });
    $('#clearF').onclick = () => { Object.assign(F, { mq: '', pMin: '', pMax: '', cond: '', seller: '전체', status: '판매중' }); F.brands.clear(); F.years.clear(); F.comps.clear(); F.mats.clear(); F.bands.clear(); rerender(); };
    $('#sort').onchange = (e) => { F.sort = e.target.value; rerender(); };
    $('#ftoggle').onclick = () => { F.open = !F.open; rerender(); };
  }

  // ---------- 상세 ----------
  async function viewItem(id) {
    let l = S.listings.find(x => x.id === id);
    if (!l) { const { data } = await sb.from('listings').select('*').eq('id', id).maybeSingle(); l = data ? fromRow(data) : null; }
    if (l && l.deleted) l = null;
    if (!l) { $('#app').innerHTML = `<div class="empty" style="margin-top:30px">글을 찾을 수 없어요. <a href="#/">목록으로</a></div>`; return; }
    const s = seller(l);
    const mine = !!(S.user && S.user.id === l.sellerId);
    const buy = isBuy(l), done = l.status === '판매완료';
    const nextBump = l.bumpedAt + BUMP_HOURS * 3600e3;
    const canBump = mine && !done && Date.now() >= nextBump;
    $('#app').innerHTML = `
      <p style="margin-top:18px"><a href="#/">← ${buy ? '매입 글' : '매물'} 목록</a></p>
      ${isSample(l) ? '<div class="sample-warn"><b>예시 글이에요.</b> 거래소 화면을 보여 주려고 운영진이 올린 글이라 실제로 파는 시계가 아니고, 가격·리테일가도 지어낸 숫자예요. 사진은 같은 브랜드의 자유 이용 참고 사진이라 글의 모델과 다를 수 있어요.</div>' : ''}
      <div class="detail">
        <div class="gallery">
          <div class="main">${l.photos[0] ? `<img id="mainPh" src="${esc(l.photos[0])}" alt="${esc(l.model)}">` : ''}</div>
          <div class="thumbs">${l.photos.map((ph, i) => `<img src="${esc(ph)}" class="${i === 0 ? 'on' : ''}" alt="사진 ${i + 1}">`).join('')}</div>
        </div>
        <div class="info">
          <div>${buy ? '<span class="badge b-buy">삽니다</span> ' : ''}${l.premium && !buy && !done ? '<span class="badge b-premium">프리미엄</span> ' : ''}${l.status !== '판매중' ? `<span class="badge ${done ? 'b-sold' : 'b-rsv'}">${esc(statusLabel(l))}</span>` : ''}${l.hidden ? ' <span class="badge b-sold">숨김 처리됨</span>' : ''}</div>
          <div class="note">${esc(l.brand)}</div>
          <h1>${esc(l.model)}</h1>
          <div class="note">레퍼런스 ${esc(l.ref)}</div>
          <div class="price">${buy ? '<span class="note">희망가 </span>' : ''}${won(l.price)}</div>
          ${pctHtml(pct(l.price, l.retail))} <span class="note">(리테일 ${won(l.retail)})</span>
          ${done && l.soldPrice ? `<p><b>실제 판매가 ${won(l.soldPrice)}</b> · ${pctHtml(pct(l.soldPrice, l.retail))}</p>` : ''}
          <table class="spec">
            <tr><th>${buy ? '원하는 연식' : '스탬핑 날짜'}</th><td>${esc(l.year)}${buy ? ' 이후' : ''}</td></tr>
            <tr><th>케이스 소재</th><td>${esc(l.caseMat || '미기재')}${buy && l.caseMat && l.caseMat !== '상관없음' ? ' (원하는 조건)' : ''}</td></tr>
            <tr><th>브레이슬릿</th><td>${esc(l.band || '미기재')}${buy && l.band && l.band !== '상관없음' ? ' (원하는 조건)' : ''}</td></tr>
            <tr><th>구성품</th><td>박스 ${l.box ? 'O' : 'X'} · 보증서 ${l.papers ? 'O' : 'X'}${buy ? ' (원하는 조건)' : ''}</td></tr>
            <tr><th>상태 점수</th><td>${esc(l.condition)} / 10${buy ? ' 이상' : ''}</td></tr>
            ${buy ? '' : `<tr><th>폴리싱</th><td>${esc(l.polished)}</td></tr><tr><th>오버홀·수리</th><td>${esc(l.service)}</td></tr>`}
            <tr><th>거래 방법</th><td>${esc((l.trade || []).join(', '))}${l.region ? ' · ' + esc(l.region) : ''}</td></tr>
            <tr><th>연락처</th><td>${l.contact ? esc(l.contact) : '<span class="note">연락처를 적지 않았어요</span>'}</td></tr>
            <tr><th>등록</th><td>${new Date(l.createdAt).toLocaleDateString('ko-KR')} · 끌어올림 ${ago(l.bumpedAt)}</td></tr>
          </table>
          ${l.desc ? `<p style="white-space:pre-wrap">${esc(l.desc)}</p>` : ''}
          <div class="seller"><b>${esc(s.nick)}</b>${isPartner(s) ? '<span class="badge b-dealer">인증 협력사</span>' : '<span class="note">개인 회원</span>'}<span class="note" style="margin-left:auto">진행 중인 글 ${S.listings.filter(x => x.sellerId === l.sellerId && x.status !== '판매완료' && !x.hidden && !x.deleted).length}개</span></div>
          ${mine ? `
            <div class="owner-tools">
              ${!done ? `<button class="btn line small" id="bump" ${canBump ? '' : 'disabled'}>끌어올리기</button>` : ''}
              ${l.status === '판매중' ? `<button class="btn line small" id="rsv">${buy ? '협의중으로' : '예약중으로'}</button>` : ''}
              ${l.status === '예약중' ? `<button class="btn line small" id="unrsv">${buy ? '구매중으로' : '판매중으로'}</button>` : ''}
              ${!done ? `<button class="btn small" id="sold">${buy ? '구매완료 처리' : '판매완료 처리'}</button>` : ''}
              ${!done ? `<a class="btn line small" href="#/edit/${esc(l.id)}">수정</a>` : ''}
              ${done && !buy ? '<button class="btn line small" id="fixSold">판매가 고치기</button>' : ''}
              ${done ? `<button class="btn line small" id="undoSold">${buy ? '구매완료' : '판매완료'} 취소</button>` : ''}
              <button class="btn line small" id="del">삭제</button>
            </div>
            ${!canBump && !done ? `<p class="note">끌어올리기는 ${BUMP_HOURS}시간에 한 번이에요. 다음 가능: ${new Date(nextBump).toLocaleString('ko-KR')}</p>` : ''}
            <div id="ownerBox"></div>` : `
            <div class="owner-tools"><button class="btn line small" id="report">허위·가품 신고</button>${isAdmin() ? ` <button class="btn line small" id="admPrem">운영: 프리미엄 ${l.premium ? '끄기' : '켜기'}</button>` : ''}</div><div id="reportBox"></div>`}
          <p class="note" style="margin-top:14px">컬렉사는 거래 당사자가 아니며 감정을 직접 하지 않습니다. 확실한 확인은 협력 감정 업체를 이용하세요.</p>
        </div>
      </div>`;
    document.querySelectorAll('.thumbs img').forEach(im => im.onclick = () => { $('#mainPh').src = im.src; document.querySelectorAll('.thumbs img').forEach(x => x.classList.remove('on')); im.classList.add('on'); });
    const upd = async (patch, msg) => {
      const { error } = await sb.from('listings').update(patch).eq('id', id);
      if (error) { toast(errMsg(error)); return; }
      toast(msg); await loadAll(true); viewItem(id);
    };
    const askSold = (title, initial) => {
      $('#ownerBox').innerHTML = `<div class="calc" style="margin-top:12px">${title}
        <div class="range" style="margin-top:8px"><input type="number" id="soldPrice" min="1" value="${esc(initial)}" aria-label="실제 판매가(만원)"><span>만원</span><button class="btn gold small" id="soldOk" type="button">확인</button></div><div id="soldWarn" class="note" style="color:#f4d9a0;margin-top:6px"></div></div>`;
      let warned = false;
      $('#soldOk').onclick = () => {
        const v = Number($('#soldPrice').value);
        if (!v || v <= 0) { toast('실제 판매가를 숫자로 적어 주세요'); return; }
        const r = v / l.price;
        if (!warned && (r > 1.5 || r < 0.5)) { warned = true; $('#soldWarn').textContent = `올린 가격(${won(l.price)})과 많이 달라요. 숫자를 다시 확인하고, 맞으면 한 번 더 눌러 주세요.`; return; }
        upd({ status: '판매완료', sold_price: v }, '판매완료로 바꿨어요. 시세에 반영됐어요');
      };
    };
    if (mine) {
      $('#bump') && ($('#bump').onclick = () => upd({ bumped_at: new Date().toISOString() }, '맨 위로 올렸어요'));
      $('#rsv') && ($('#rsv').onclick = () => upd({ status: '예약중' }, '상태를 바꿨어요'));
      $('#unrsv') && ($('#unrsv').onclick = () => upd({ status: '판매중' }, '상태를 바꿨어요'));
      $('#sold') && ($('#sold').onclick = () => buy ? upd({ status: '판매완료' }, '구매완료로 바꿨어요') : askSold('실제로 판 가격을 적어 주세요. 이 가격이 컬렉사 시세가 됩니다.', l.price));
      $('#fixSold') && ($('#fixSold').onclick = () => askSold('실제 판매가를 바르게 고쳐 주세요.', l.soldPrice));
      $('#undoSold') && ($('#undoSold').onclick = () => upd({ status: '판매중' }, '다시 진행 중으로 바꿨어요. 시세에서 빠졌어요'));
      $('#del').onclick = () => {
        $('#ownerBox').innerHTML = `<div class="calc" style="margin-top:12px">이 글을 지울까요? 지우면 되돌릴 수 없고 목록과 시세에서 빠집니다.
          <p style="margin:8px 0 0"><button class="btn gold small" id="delOk" type="button">지우기</button> <button class="btn line small" id="delNo" type="button">그만두기</button></p></div>`;
        $('#delNo').onclick = () => { $('#ownerBox').innerHTML = ''; };
        $('#delOk').onclick = async () => {
          const { error } = await sb.from('listings').update({ deleted: true }).eq('id', id);
          if (error) { toast(errMsg(error)); return; }
          toast('글을 지웠어요'); await loadAll(true); location.hash = '#/my';
        };
      };
    } else {
      $('#admPrem') && ($('#admPrem').onclick = () => upd({ premium: !l.premium }, '프리미엄 표시를 바꿨어요'));
      $('#report').onclick = () => {
        if (!S.user) { toast('신고는 로그인 후에 할 수 있어요'); location.hash = '#/login?next=' + encodeURIComponent('#/item/' + id); return; }
        $('#reportBox').innerHTML = `<div class="fld"><label for="rr">신고 사유</label><select id="rr"><option>없는 물건(허위·미끼 매물)</option><option>가품 의심</option><option>이미 판매된 물건</option><option>거래와 관계없는 홍보</option></select>
          <button class="btn small" id="rok" type="button" style="margin-top:8px;align-self:flex-start">신고하기</button></div>`;
        $('#rok').onclick = async () => {
          const { error } = await sb.from('reports').insert({ listing_id: id, reason: $('#rr').value });
          if (error) { toast(errMsg(error)); return; }
          $('#reportBox').innerHTML = '<p class="note">신고가 접수됐어요. 운영진이 확인한 뒤 처리하고 기록으로 남깁니다.</p>';
        };
      };
    }
  }

  // ---------- 등록·수정 ----------
  async function viewForm(editId, kindHint) {
    if (!S.user) { location.hash = '#/login?next=' + encodeURIComponent(editId ? '#/edit/' + editId : '#/new'); return; }
    const u = me();
    if (!u) { $('#app').innerHTML = '<div class="empty" style="margin-top:30px">회원 정보를 불러오지 못했어요. 새로고침해 주세요.</div>'; return; }
    const ex = editId ? S.listings.find(x => x.id === editId) : null;
    if (editId && (!ex || ex.sellerId !== S.user.id)) { $('#app').innerHTML = '<div class="empty" style="margin-top:30px">내 글만 수정할 수 있어요.</div>'; return; }
    if (ex && ex.status === '판매완료') { $('#app').innerHTML = `<div class="empty" style="margin-top:30px">완료된 글은 수정할 수 없어요. 가격이 틀렸다면 상세 화면의 '판매가 고치기'를 써 주세요. <a href="#/item/${esc(ex.id)}">글로 돌아가기</a></div>`; return; }
    if (u.type === '협력사' && !u.verified) { $('#app').innerHTML = `<div class="form"><h1>사업자 인증 대기 중</h1><p>협력사 계정은 사업자 인증이 끝난 뒤에 글을 올릴 수 있어요. 인증은 운영진이 확인한 뒤 바로 처리해 드려요.</p></div>`; return; }
    const v = ex ? Object.assign({}, ex) : { kind: kindHint === 'buy' ? 'buy' : 'sell', brand: '', model: '', ref: '', year: '', retail: '', price: '', box: true, papers: true, condition: 9, polished: '없음', service: '없음', trade: ['직거래'], region: '', contact: '', desc: '', photos: [] };
    let kind = v.kind || 'sell';
    const photos = v.photos.map(url => ({ url }));   // {url} 이미 올린 사진, {blob, preview} 새 사진
    let busy = false;
    const draw = () => {
      const buy = kind === 'buy';
      const minPh = buy ? 1 : (ex && ex.kind === 'sell' ? Math.min(MIN_PHOTOS, Math.max(1, ex.photos.length)) : MIN_PHOTOS);
      $('#app').innerHTML = `
      <form class="form" id="lf" novalidate>
        <h1>${ex ? '글 수정' : buy ? '삽니다 (매입) 글 쓰기' : '매물 등록'}</h1>
        ${ex ? '' : `<div class="tabs" style="margin:10px 0 0"><button type="button" data-k="sell" class="${buy ? '' : 'on'}">팝니다</button><button type="button" data-k="buy" class="${buy ? 'on' : ''}">삽니다 (매입)</button></div>`}
        <p class="note">${buy ? '찾는 시계와 희망가를 적어 주세요. 모델번호·리테일가·희망가를 빠뜨리면 올라가지 않아요.' : '모델번호·리테일가·판매가를 빠뜨리면 올라가지 않아요. 판매되면 바로 판매완료로 바꿔 주세요. 없는 물건(허위·미끼)이나 가품 매물은 즉시 퇴출됩니다.'}</p>
        <div class="row">
          <div class="fld"><label for="fBrand">브랜드 <span class="req">*</span></label><select id="fBrand"><option value="">선택</option><optgroup label="인기 브랜드">${window.CATALOG.filter(b => b.top).map(b => `<option value="${esc(b.brand)}" ${v.brand === b.brand ? 'selected' : ''}>${esc(b.brand)}${b.brand !== b.en ? ' · ' + esc(b.en) : ''}</option>`).join('')}</optgroup><optgroup label="전체 브랜드 (A~Z)">${window.CATALOG.filter(b => !b.top).slice().sort((a, b) => a.en.localeCompare(b.en)).map(b => `<option value="${esc(b.brand)}" ${v.brand === b.brand ? 'selected' : ''}>${esc(b.en)}${b.brand !== b.en ? ' · ' + esc(b.brand) : ''}</option>`).join('')}</optgroup></select></div>
          <div class="fld"><label for="fModel">모델 <span class="req">*</span></label><input id="fModel" list="models" value="${esc(v.model)}" placeholder="목록에서 고르거나 직접 입력" autocomplete="off"><datalist id="models"></datalist></div>
        </div>
        <div class="row">
          <div class="fld"><label for="fRef">모델번호(레퍼런스) <span class="req">*</span></label><input id="fRef" list="refs" value="${esc(v.ref)}" placeholder="예: 126610LN"><datalist id="refs"></datalist><span class="hint">목록에 있는 번호를 넣으면 브랜드·모델이 자동으로 채워져요</span></div>
          <div class="fld"><label for="fYear">${buy ? '원하는 연식 (이후)' : '스탬핑 날짜'} <span class="req">*</span></label><input id="fYear" type="month" value="${esc(v.year)}" placeholder="2023-05"></div>
        </div>
        <div class="row">
          <div class="fld"><label for="fRetail">리테일가 (만원) <span class="req">*</span></label><input id="fRetail" type="number" min="1" value="${esc(v.retail)}" placeholder="보증서 연도의 공식 매장가 (직접 입력)"></div>
          <div class="fld"><label for="fPrice">${buy ? '희망가' : '판매가'} (만원) <span class="req">*</span></label><input id="fPrice" type="number" min="1" value="${esc(v.price)}"></div>
        </div>
        <div class="calc" id="calc"></div>
        <div class="row">
          <div class="fld"><label for="fMat">케이스 소재 <span class="req">*</span></label><select id="fMat"><option value="">선택</option>${(buy ? MATS.concat('상관없음') : MATS).map(m => `<option ${v.caseMat === m ? 'selected' : ''}>${m}</option>`).join('')}</select><span class="hint">콤비 = 스틸+금, 금통 = 옐로·로즈 골드 포함</span></div>
          <div class="fld"><label for="fBand">브레이슬릿 <span class="req">*</span></label><select id="fBand"><option value="">선택</option>${(buy ? BANDS.concat('상관없음') : BANDS).map(m => `<option ${v.band === m ? 'selected' : ''}>${m}</option>`).join('')}</select><span class="hint">러버·기타 = 러버·직물(나토) 줄 등</span></div>
        </div>
        <div class="row3">
          <div class="fld"><label>구성품${buy ? ' (원하는 조건)' : ''}</label><div class="checks"><label class="chk"><input type="checkbox" id="fBox2" ${v.box ? 'checked' : ''}>박스</label><label class="chk"><input type="checkbox" id="fPapers2" ${v.papers ? 'checked' : ''}>보증서</label></div></div>
          <div class="fld"><label for="fCond2">상태 점수${buy ? ' (이상)' : ' (10점 만점)'}</label><select id="fCond2">${[10, 9, 8, 7, 6, 5].map(n => `<option value="${n}" ${Number(v.condition) === n ? 'selected' : ''}>${n}점${n === 10 ? ' · 미착용' : n === 9 ? ' · 생활기스 거의 없음' : n === 8 ? ' · 생활기스 있음' : ' · 찍힘·깊은 기스'}</option>`).join('')}</select></div>
          <div class="fld"><label for="fRegion">거래 지역</label><input id="fRegion" value="${esc(v.region)}" placeholder="예: 서울 종로"></div>
        </div>
        ${buy ? '' : `<div class="row"><div class="fld"><label for="fPol">폴리싱 이력</label><input id="fPol" value="${esc(v.polished)}"></div><div class="fld"><label for="fSvc">오버홀·수리 이력</label><input id="fSvc" value="${esc(v.service)}"></div></div>`}
        <div class="fld"><label>거래 방법</label><div class="checks">${['직거래', '택배', '검증거래'].map(t => `<label class="chk"><input type="checkbox" name="trade" value="${t}" ${(v.trade || []).includes(t) ? 'checked' : ''}>${t}</label>`).join('')}</div></div>
        <div class="fld"><label for="fContact">연락처 (선택)</label><input id="fContact" value="${esc(v.contact)}" placeholder="전화·카톡·오픈채팅 등 자유. 거래와 관계없는 홍보는 금지"></div>
        <div class="fld"><label for="fDesc">하고 싶은 말</label><textarea id="fDesc">${esc(v.desc)}</textarea></div>
        <div class="fld"><label for="fPh">사진 <span class="req">*</span></label><input id="fPh" type="file" accept="image/*" multiple><span class="hint">${buy ? '찾는 시계 참고 사진 1장 이상' : `직접 찍은 사진 ${MIN_PHOTOS}장 이상, 그중 1장은 닉네임·오늘 날짜 메모와 함께 (최대 ${MAX_PHOTOS}장)`}</span><div class="photos" id="phs"></div></div>
        <div class="err" id="ferr" role="alert"></div>
        <p style="margin-top:20px;display:flex;gap:10px"><button class="btn gold" type="submit" id="submitBtn">${ex ? '수정 저장' : '올리기'}</button><a class="btn line" href="${ex ? '#/item/' + esc(ex.id) : '#/'}">취소</a></p>
      </form>`;
      bind(minPh, buy);
    };
    const collect = (buy) => ({
      kind, brand: $('#fBrand').value, model: $('#fModel').value.trim(), ref: normRef($('#fRef').value), year: $('#fYear').value.trim(),
      retail: Number($('#fRetail').value), price: Number($('#fPrice').value), caseMat: $('#fMat').value, band: $('#fBand').value,
      box: $('#fBox2').checked, papers: $('#fPapers2').checked, condition: Number($('#fCond2').value),
      region: $('#fRegion').value.trim(),
      polished: buy ? '없음' : ($('#fPol').value.trim() || '없음'), service: buy ? '없음' : ($('#fSvc').value.trim() || '없음'),
      trade: [...document.querySelectorAll('input[name=trade]:checked')].map(x => x.value),
      contact: $('#fContact').value.trim(), desc: $('#fDesc').value.trim()
    });
    const bind = (minPh, buy) => {
      document.querySelectorAll('[data-k]').forEach(b => b.onclick = () => { Object.assign(v, collect(kind === 'buy')); kind = b.dataset.k; draw(); });
      const fillModels = () => {
        const b = window.CATALOG.find(x => x.brand === $('#fBrand').value);
        $('#models').innerHTML = b ? (b.models || []).map(m => `<option value="${esc(m.name)}">`).join('') : '';
        $('#fModel').value = v.model || '';
        fillRefs();
      };
      const fillRefs = () => {
        const b = window.CATALOG.find(x => x.brand === $('#fBrand').value);
        const m = b && (b.models || []).find(x => x.name === $('#fModel').value.trim());
        $('#refs').innerHTML = m ? (m.refs || []).map(r => `<option value="${esc(r.ref)}">`).join('') : '';
      };
      const calc = () => {
        const x = pct(Number($('#fPrice').value), Number($('#fRetail').value));
        $('#calc').innerHTML = x == null ? `리테일가와 ${buy ? '희망가' : '판매가'}를 넣으면 리테일 대비 %가 바로 계산돼요.` : `리테일 ${won($('#fRetail').value)} → ${buy ? '희망가' : '판매가'} ${won($('#fPrice').value)} · <b>리테일 대비 ${pctTxt(x)}</b>`;
      };
      const drawPhotos = () => {
        $('#phs').innerHTML = photos.map((p, i) => `<div class="p"><img src="${esc(p.url || p.preview)}" alt="사진 ${i + 1}"><button type="button" data-del="${i}" aria-label="사진 ${i + 1} 빼기">✕</button></div>`).join('');
        document.querySelectorAll('[data-del]').forEach(b => b.onclick = () => { photos.splice(Number(b.dataset.del), 1); drawPhotos(); });
      };
      $('#fBrand').onchange = () => { v.model = ''; fillModels(); };
      $('#fModel').oninput = () => { v.model = $('#fModel').value.trim(); fillRefs(); };
      let lastHit = (findRef(v.ref) || {}).ref;
      $('#fRef').oninput = () => {
        const hit = findRef($('#fRef').value);
        if (hit && hit.ref !== lastHit) {
          lastHit = hit.ref;
          if ($('#fBrand').value !== hit.brand) $('#fBrand').value = hit.brand;
          v.model = hit.model; fillModels(); calc();
        }
      };
      $('#fRetail').oninput = calc; $('#fPrice').oninput = calc;
      $('#fPh').onchange = async (e) => {
        const files = [...e.target.files].slice(0, MAX_PHOTOS - photos.length);
        for (const f of files) { try { photos.push(await shrink(f)); } catch (err) { toast('사진을 읽지 못했어요: ' + f.name); } }
        e.target.value = ''; drawPhotos();
      };
      fillModels(); drawPhotos(); calc();
      $('#lf').onsubmit = async (e) => {
        e.preventDefault();
        if (busy) return;
        const d = collect(buy);
        const miss = [];
        if (!d.brand) miss.push('브랜드'); if (!d.model) miss.push('모델'); if (!d.ref) miss.push('모델번호');
        if (!/^\d{4}-\d{2}$/.test(d.year)) miss.push(buy ? '원하는 연식(예: 2023-05)' : '스탬핑 날짜(예: 2023-05)');
        if (!d.caseMat) miss.push('케이스 소재'); if (!d.band) miss.push('브레이슬릿');
        if (!(d.retail > 0)) miss.push('리테일가'); if (!(d.price > 0)) miss.push(buy ? '희망가' : '판매가');
        if (photos.length < minPh) miss.push(`사진 ${minPh}장 이상 (지금 ${photos.length}장)`);
        if (miss.length) { $('#ferr').textContent = '빠지거나 틀린 칸: ' + miss.join(', '); return; }
        busy = true; $('#submitBtn').disabled = true; $('#ferr').textContent = '';
        try {
          const urls = [];
          for (let i = 0; i < photos.length; i++) {
            const p = photos[i];
            if (p.url) { urls.push(p.url); continue; }
            $('#submitBtn').textContent = `사진 올리는 중 ${i + 1}/${photos.length}`;
            const path = `${S.user.id}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`;
            const { error } = await sb.storage.from('photos').upload(path, p.blob, { contentType: 'image/jpeg', upsert: false });
            if (error) throw error;
            p.url = sb.storage.from('photos').getPublicUrl(path).data.publicUrl; delete p.blob; urls.push(p.url);
          }
          $('#submitBtn').textContent = '저장하는 중…';
          const row = toRow(Object.assign(d, { photos: urls }));
          let id;
          if (ex) {
            delete row.kind;
            const { error } = await sb.from('listings').update(row).eq('id', ex.id);
            if (error) throw error; id = ex.id;
          } else {
            const { data, error } = await sb.from('listings').insert(Object.assign(row, { seller_id: S.user.id })).select('id').single();
            if (error) throw error; id = data.id;
          }
          await loadAll(true);
          toast(ex ? '수정했어요' : '글을 올렸어요'); location.hash = '#/item/' + id;
        } catch (err) {
          $('#ferr').textContent = errMsg(err);
          busy = false; $('#submitBtn').disabled = false; $('#submitBtn').textContent = ex ? '수정 저장' : '올리기';
        }
      };
    };
    draw();
  }
  function shrink(file) {
    return new Promise((res, rej) => {
      const fr = new FileReader();
      fr.onerror = rej;
      fr.onload = () => {
        const img = new Image();
        img.onerror = rej;
        img.onload = () => {
          const s = Math.min(1, 1400 / Math.max(img.width, img.height));
          const c = document.createElement('canvas'); c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
          c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
          c.toBlob(b => b ? res({ blob: b, preview: c.toDataURL('image/jpeg', 0.6) }) : rej(new Error('사진 변환 실패')), 'image/jpeg', 0.85);
        };
        img.src = fr.result;
      };
      fr.readAsDataURL(file);
    });
  }

  // ---------- 로그인·가입 ----------
  const SITE = () => location.origin + location.pathname;
  function viewLogin(mode, next) {
    const isJoin = mode === 'join';
    $('#app').innerHTML = `
      <form class="form" id="af" style="max-width:480px" novalidate>
        <h1>${isJoin ? '회원가입' : '로그인'}</h1>
        <p class="note">${isJoin ? '개인 회원은 가입하면 바로 글을 올릴 수 있어요. 협력사(판매상·감정·수리·필름 업체)는 사업자 인증 뒤에 올릴 수 있어요.' : ''}</p>
        ${isJoin ? `
          <div class="fld"><label>회원 유형</label><div class="checks"><label class="chk"><input type="radio" name="ut" value="개인" checked>개인</label><label class="chk"><input type="radio" name="ut" value="협력사">협력사 (판매상·업체)</label></div></div>
          <div class="fld"><label for="aNick">닉네임 <span class="req">*</span></label>
            <div class="inrow"><input id="aNick" maxlength="20"><button type="button" class="btn line small" id="chkNick">중복확인</button></div><span class="hint" id="nickMsg"></span></div>
          <div id="bizF" hidden>
            <div class="fld"><label for="aBizName">상호 <span class="req">*</span></label><input id="aBizName"></div>
            <div class="fld"><label for="aBizNo">사업자등록번호 <span class="req">*</span></label><input id="aBizNo" placeholder="000-00-00000"><span class="hint">운영진이 확인한 뒤 '인증 협력사' 배지가 붙어요</span></div>
          </div>` : ''}
        <div class="fld"><label for="aEmail">이메일 <span class="req">*</span></label>
          ${isJoin ? `<input id="aEmail" type="email" autocomplete="username"><span class="hint" id="emailMsg">가입 확인과 비밀번호 찾기에 쓰여요. 이미 가입한 이메일이면 가입하기를 누를 때 알려 드려요</span>` : '<input id="aEmail" type="email" autocomplete="username">'}</div>
        <div class="fld"><label for="aPw">비밀번호 <span class="req">*</span></label><input id="aPw" type="password" autocomplete="${isJoin ? 'new-password' : 'current-password'}" minlength="8">${isJoin ? '<span class="hint">8자 이상, 영문과 숫자를 섞어 주세요</span>' : ''}</div>
        ${isJoin ? '<div class="fld"><label for="aPw2">비밀번호 확인 <span class="req">*</span></label><input id="aPw2" type="password" autocomplete="new-password"><span class="hint" id="pwMsg"></span></div><label class="chk" style="margin-top:14px"><input type="checkbox" id="agree"> (필수) <a href="#/privacy" target="_blank">개인정보 수집·이용</a>과 <a href="#/terms" target="_blank">이용 규칙</a>에 동의해요</label>' : ''}
        <div class="err" id="aerr" role="alert"></div>
        <p style="margin-top:18px"><button class="btn gold" type="submit" id="aBtn" style="width:100%">${isJoin ? '가입하기' : '로그인'}</button></p>
        <p class="note" style="text-align:center">${isJoin ? '이미 회원인가요? <a href="#/login">로그인</a>' : '처음이신가요? <a href="#/join">회원가입</a> · <a href="#/forgot">비밀번호 찾기</a> · <a href="#/resend">확인 메일 다시 받기</a>'}</p>
      </form>`;
    const checked = { nick: '', email: '' };
    if (isJoin) {
      document.querySelectorAll('input[name=ut]').forEach(r => r.onchange = () => { $('#bizF').hidden = document.querySelector('input[name=ut]:checked').value !== '협력사'; });
      const setMsg = (id, ok, txt) => { const el = $('#' + id); el.textContent = txt; el.style.color = ok ? 'var(--ok)' : 'var(--wine)'; };
      $('#aNick').oninput = () => { checked.nick = ''; $('#nickMsg').textContent = ''; };
      $('#chkNick').onclick = async () => {
        const n = $('#aNick').value.trim();
        if (!n) return setMsg('nickMsg', false, '닉네임을 적어 주세요');
        const { data, error } = await sb.rpc('nick_taken', { n });
        if (error) return setMsg('nickMsg', false, errMsg(error));
        if (data) { checked.nick = ''; setMsg('nickMsg', false, '이미 쓰는 닉네임이에요'); } else { checked.nick = n; setMsg('nickMsg', true, '쓸 수 있는 닉네임이에요'); }
      };
      const pwCheck = () => { const a = $('#aPw').value, b = $('#aPw2').value; if (!b) { $('#pwMsg').textContent = ''; return; } setMsg('pwMsg', a === b, a === b ? '비밀번호가 같아요' : '비밀번호가 서로 달라요'); };
      $('#aPw').oninput = pwCheck; $('#aPw2').oninput = pwCheck;
    }
    $('#af').onsubmit = async (e) => {
      e.preventDefault();
      const email = $('#aEmail').value.trim().toLowerCase(), pw = $('#aPw').value;
      const err = (m) => { $('#aerr').textContent = m; $('#aBtn').disabled = false; };
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return err('이메일을 확인해 주세요');
      if (!pw) return err('비밀번호를 적어 주세요');
      $('#aBtn').disabled = true;
      if (isJoin) {
        if (pw.length < 8 || !/[A-Za-z]/.test(pw) || !/\d/.test(pw)) return err('비밀번호는 8자 이상, 영문과 숫자를 섞어 주세요');
        if (pw !== $('#aPw2').value) return err('비밀번호 확인이 서로 달라요');
        const type = document.querySelector('input[name=ut]:checked').value;
        const nick = $('#aNick').value.trim();
        if (!nick) return err('닉네임을 적어 주세요');
        if (checked.nick !== nick) return err('닉네임 중복확인을 눌러 주세요');
        if (!$('#agree').checked) return err('개인정보 수집·이용에 동의해 주세요');
        const meta = { nick, type };
        if (type === '협력사') {
          meta.biz_name = $('#aBizName').value.trim(); meta.biz_no = $('#aBizNo').value.trim();
          if (!meta.biz_name || !/^\d{3}-?\d{2}-?\d{5}$/.test(meta.biz_no)) return err('상호와 사업자등록번호(10자리)를 확인해 주세요');
        }
        const { data, error } = await sb.auth.signUp({ email, password: pw, options: { data: meta, emailRedirectTo: SITE() + '#/welcome' } });
        if (error) return err(errMsg(error));
        if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) return err('이미 가입한 이메일이에요. 로그인하거나 비밀번호 찾기를 써 주세요');
        if (data.session) { await loadSession(); toast('가입했어요'); location.hash = next || '#/'; return; }
        $('#app').innerHTML = `<div class="form" style="max-width:480px"><h1>메일을 확인해 주세요</h1>
          <p><b>${esc(email)}</b>로 <b>[컬렉사] 회원가입 확인</b> 메일을 보냈어요. 메일의 '가입 확인하기'를 누르면 가입이 끝나요.</p>
          <p class="note">메일이 안 보이면 스팸함을 확인해 주세요. 링크가 만료됐다고 나오면 아래에서 다시 받을 수 있어요.</p>
          <p style="display:flex;gap:8px;flex-wrap:wrap"><a class="btn line" href="#/login">로그인 화면으로</a><a class="btn line" href="#/resend">확인 메일 다시 받기</a></p></div>`;
      } else {
        const { error } = await sb.auth.signInWithPassword({ email, password: pw });
        if (error) return err(errMsg(error));
        await loadSession(); toast((me() ? me().nick : '') + '님, 반가워요'); location.hash = next || '#/';
      }
    };
  }
  // 이메일 한 칸짜리 화면 (비밀번호 찾기·확인 메일 다시 받기)
  function viewMailForm(kind) {
    const forgot = kind === 'forgot';
    $('#app').innerHTML = `
      <form class="form" id="mf" style="max-width:480px" novalidate>
        <h1>${forgot ? '비밀번호 찾기' : '확인 메일 다시 받기'}</h1>
        <p class="note">${forgot ? '가입한 이메일을 적으면 비밀번호를 새로 정하는 링크를 보내 드려요.' : '가입한 이메일을 적으면 가입 확인 메일을 다시 보내 드려요.'}</p>
        <div class="fld"><label for="mEmail">이메일</label><input id="mEmail" type="email" autocomplete="username"></div>
        <div class="err" id="merr" role="alert"></div>
        <p style="margin-top:18px"><button class="btn gold" type="submit" id="mBtn" style="width:100%">메일 보내기</button></p>
        <p class="note" style="text-align:center"><a href="#/login">로그인 화면으로</a></p>
      </form>`;
    $('#mf').onsubmit = async (e) => {
      e.preventDefault();
      const email = $('#mEmail').value.trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { $('#merr').textContent = '이메일을 확인해 주세요'; return; }
      $('#mBtn').disabled = true;
      const { error } = forgot
        ? await sb.auth.resetPasswordForEmail(email, { redirectTo: SITE() + '#/reset' })
        : await sb.auth.resend({ type: 'signup', email, options: { emailRedirectTo: SITE() + '#/welcome' } });
      if (error) { $('#merr').textContent = errMsg(error); $('#mBtn').disabled = false; return; }
      $('#app').innerHTML = `<div class="form" style="max-width:480px"><h1>메일을 보냈어요</h1><p><b>${esc(email)}</b>로 메일을 보냈어요. 가입한 이메일이 맞다면 몇 분 안에 도착해요. 스팸함도 확인해 주세요.</p><p><a class="btn line" href="#/login">로그인 화면으로</a></p></div>`;
    };
  }
  function viewReset() {
    if (!S.user || sessionStorage.getItem('cx_recovery') !== '1') { $('#app').innerHTML = `<div class="form" style="max-width:480px"><h1>링크가 만료됐어요</h1><p>비밀번호 변경 링크는 한 번만, 짧은 시간 동안 쓸 수 있어요. 다시 받아 주세요.</p><p><a class="btn gold" href="#/forgot">비밀번호 찾기 다시 하기</a></p></div>`; return; }
    $('#app').innerHTML = `
      <form class="form" id="rf" style="max-width:480px" novalidate>
        <h1>새 비밀번호 정하기</h1>
        <div class="fld"><label for="rPw">새 비밀번호</label><input id="rPw" type="password" autocomplete="new-password"><span class="hint">8자 이상, 영문과 숫자를 섞어 주세요</span></div>
        <div class="fld"><label for="rPw2">새 비밀번호 확인</label><input id="rPw2" type="password" autocomplete="new-password"></div>
        <div class="err" id="rerr" role="alert"></div>
        <p style="margin-top:18px"><button class="btn gold" type="submit" style="width:100%">비밀번호 바꾸기</button></p>
      </form>`;
    $('#rf').onsubmit = async (e) => {
      e.preventDefault();
      const a = $('#rPw').value, b = $('#rPw2').value;
      if (a.length < 8 || !/[A-Za-z]/.test(a) || !/\d/.test(a)) { $('#rerr').textContent = '8자 이상, 영문과 숫자를 섞어 주세요'; return; }
      if (a !== b) { $('#rerr').textContent = '비밀번호 확인이 서로 달라요'; return; }
      const { error } = await sb.auth.updateUser({ password: a });
      if (error) { $('#rerr').textContent = errMsg(error); return; }
      sessionStorage.removeItem('cx_recovery'); toast('비밀번호를 바꿨어요'); location.hash = '#/';
    };
  }
  // 메일 링크는 이 화면만 연다. 실제 확인은 버튼을 눌러야 일어나서, 메일 앱이 링크를 미리 열어 봐도 만료되지 않는다.
  function viewConfirm(th, type) {
    const ok = ['signup', 'email', 'recovery', 'email_change', 'invite'];
    if (!th || !ok.includes(type)) { viewLinkError(); return; }
    const isRec = type === 'recovery';
    $('#app').innerHTML = `<div class="form" style="max-width:480px"><h1>${isRec ? '비밀번호 바꾸기' : type === 'email_change' ? '이메일 변경 확인' : '가입 확인'}</h1>
      <p>${isRec ? '아래 버튼을 누르면 새 비밀번호를 정하는 화면으로 가요.' : '아래 버튼을 누르면 확인이 끝나고 바로 로그인돼요.'}</p>
      <p><button class="btn gold" id="cfm" type="button">${isRec ? '새 비밀번호 정하기' : '확인하고 시작하기'}</button></p></div>`;
    $('#cfm').onclick = async () => {
      $('#cfm').disabled = true;
      const { error } = await sb.auth.verifyOtp({ token_hash: th, type });
      if (error) { viewLinkError(); return; }
      await loadSession();
      if (isRec) { sessionStorage.setItem('cx_recovery', '1'); location.hash = '#/reset'; }
      else { toast(type === 'email_change' ? '이메일을 바꿨어요' : '가입이 끝났어요. 환영해요'); location.hash = '#/'; }
    };
  }
  function viewLinkError(desc) {
    $('#app').innerHTML = `<div class="form" style="max-width:480px"><h1>링크가 만료됐어요</h1>
      <p>메일 링크는 한 번만, 짧은 시간 동안 쓸 수 있어요. 메일 앱이 링크를 미리 열어 보면 만료되기도 해요. 아래에서 다시 받아 주세요.</p>
      <p style="display:flex;gap:8px;flex-wrap:wrap"><a class="btn gold" href="#/resend">확인 메일 다시 받기</a><a class="btn line" href="#/forgot">비밀번호 찾기</a><a class="btn line" href="#/login">로그인</a></p></div>`;
  }

  // ---------- 내 글 ----------
  function viewMy() {
    if (!S.user) { location.hash = '#/login?next=' + encodeURIComponent('#/my'); return; }
    const u = me() || {};
    const mine = S.listings.filter(l => l.sellerId === S.user.id && !l.deleted).sort((a, b) => b.bumpedAt - a.bumpedAt);
    $('#app').innerHTML = `
      <h1 class="page-h">${esc(u.nick || '')}님의 글</h1>
      <p>${u.type === '협력사' ? (u.verified ? '<span class="badge b-dealer">인증 협력사</span> ' + esc(u.biz_name || '') : '<span class="badge b-wait">사업자 인증 대기</span> 운영진 확인 뒤 글을 올릴 수 있어요') : '개인 회원'}${u.is_admin ? ' · <a href="#/admin">운영 화면</a>' : ''}</p>
      <p style="display:flex;gap:8px;flex-wrap:wrap"><a class="btn gold" href="#/new">매물 등록</a><a class="btn line" href="#/new?kind=buy">삽니다 글 쓰기</a></p>
      ${mine.length ? `<div class="grid">${mine.map(card).join('')}</div>` : '<div class="empty">아직 올린 글이 없어요.</div>'}`;
  }

  // ---------- 운영 화면 ----------
  async function viewAdmin() {
    if (!isAdmin()) { $('#app').innerHTML = '<div class="empty" style="margin-top:30px">운영진만 볼 수 있어요.</div>'; return; }
    const [{ data: waiting }, { data: reps }] = await Promise.all([
      sb.rpc('admin_pending_partners'),
      sb.from('reports').select('*').order('created_at', { ascending: false }).limit(200)
    ]);
    $('#app').innerHTML = `
      <h1 class="page-h">운영 화면</h1>
      <h2 class="page-h" style="font-size:20px">협력사 인증 대기 ${(waiting || []).length}곳</h2>
      ${(waiting || []).length ? `<table class="ptable"><thead><tr><th>닉네임</th><th>상호</th><th>사업자등록번호</th><th></th></tr></thead><tbody>${waiting.map(w => `<tr><td>${esc(w.nick)}</td><td>${esc(w.biz_name)}</td><td>${esc(w.biz_no)}</td><td><button class="btn small" data-ok="${esc(w.id)}" type="button">인증 승인</button></td></tr>`).join('')}</tbody></table>` : '<p class="note">대기 중인 곳이 없어요.</p>'}
      <h2 class="page-h" style="font-size:20px">신고 ${(reps || []).filter(r => !r.done).length}건 처리 대기</h2>
      <h2 class="page-h" style="font-size:20px">최근 거래 완료 신고</h2>
      ${S.trades.length ? `<table class="ptable"><thead><tr><th>신고일</th><th>모델번호</th><th>실거래가</th><th>거래한 달</th><th>신고자</th><th></th></tr></thead><tbody>${S.trades.slice().sort((a, b) => ms(b.created_at) - ms(a.created_at)).slice(0, 50).map(t => `<tr><td>${new Date(t.created_at).toLocaleDateString('ko-KR')}</td><td>${esc(t.ref)}</td><td class="num">${won(t.price)}</td><td>${esc(t.month)}</td><td>${esc((S.profiles.get(t.by_user) || {}).nick || '')}</td><td><button class="btn line small" data-th="${esc(t.id)}" type="button">시세에서 빼기</button></td></tr>`).join('')}</tbody></table>` : '<p class="note">신고된 거래가 없어요.</p>'}
      <h2 class="page-h" style="font-size:20px">신고 처리 기록</h2>
      ${(reps || []).length ? `<table class="ptable"><thead><tr><th>접수</th><th>글</th><th>사유</th><th>처리</th></tr></thead><tbody>${reps.map(r => {
        const l = S.listings.find(x => x.id === r.listing_id);
        return `<tr><td>${new Date(r.created_at).toLocaleString('ko-KR')}</td><td>${l ? `<a href="#/item/${esc(l.id)}">${esc(l.brand + ' ' + l.model + ' ' + l.ref)}</a>${l.hidden ? ' (숨김)' : ''}` : '삭제된 글'}</td><td>${esc(r.reason)}</td><td>${r.done ? esc(r.result || '처리함') : `<button class="btn small" data-hide="${esc(r.id)}" data-l="${esc(r.listing_id || '')}" type="button">글 숨기기</button> ${l ? `<button class="btn small" data-ban="${esc(r.id)}" data-u="${esc(l.sellerId)}" type="button">퇴출 (모든 글 숨김)</button> ` : ''}<button class="btn line small" data-keep="${esc(r.id)}" type="button">문제없음</button>`}</td></tr>`;
      }).join('')}</tbody></table>` : '<p class="note">접수된 신고가 없어요.</p>'}`;
    document.querySelectorAll('[data-ok]').forEach(b => b.onclick = async () => {
      const { error } = await sb.from('profiles').update({ verified: true }).eq('id', b.dataset.ok);
      if (error) return toast(errMsg(error)); toast('인증 협력사로 바꿨어요'); await loadAll(true); viewAdmin();
    });
    const close = async (rid, result, lid) => {
      if (lid) { const { error } = await sb.from('listings').update({ hidden: true }).eq('id', lid); if (error) return toast(errMsg(error)); }
      const { error } = await sb.from('reports').update({ done: true, result, done_at: new Date().toISOString() }).eq('id', rid);
      if (error) return toast(errMsg(error)); toast('처리 기록을 남겼어요'); await loadAll(true); viewAdmin();
    };
    document.querySelectorAll('[data-hide]').forEach(b => b.onclick = () => close(b.dataset.hide, '글 숨김', b.dataset.l));
    document.querySelectorAll('[data-keep]').forEach(b => b.onclick = () => close(b.dataset.keep, '문제없음', null));
    document.querySelectorAll('[data-ban]').forEach(b => b.onclick = async () => {
      if (!b.dataset.sure) { b.dataset.sure = '1'; b.textContent = '정말 퇴출할까요? 한 번 더'; return; }
      const { error } = await sb.rpc('admin_ban', { uid: b.dataset.u, ban: true });
      if (error) return toast(errMsg(error));
      close(b.dataset.ban, '회원 퇴출', null);
    });
    document.querySelectorAll('[data-th]').forEach(b => b.onclick = async () => {
      const { error } = await sb.from('trades').update({ hidden: true }).eq('id', b.dataset.th);
      if (error) return toast(errMsg(error)); toast('시세에서 뺐어요'); await loadAll(true); viewAdmin();
    });
  }

  // ---------- 시세 ----------
  function viewPrice() {
    const all = S.listings.filter(l => !l.hidden && !l.deleted && !isSample(l));
    const sold = all.filter(l => !isBuy(l) && l.status === '판매완료' && l.soldPrice);
    const active = all.filter(l => !isBuy(l) && l.status !== '판매완료');
    const rows = new Map();
    const row = (ref, brand, model) => {
      const k = normRef(ref);
      if (!rows.has(k)) { const h = findRef(k); rows.set(k, { ref: k, brand: h ? h.brand : brand, model: h ? h.model : model, catRetail: h ? h.retail : null, retails: [], deals: [], ask: [] }); }
      return rows.get(k);
    };
    for (const l of sold) { const r = row(l.ref, l.brand, l.model); r.deals.push({ price: l.soldPrice, at: l.soldAt, src: '사이트' }); r.retails.push(l.retail); }
    for (const t of S.trades) { const h = findRef(t.ref); if (!h) continue; row(t.ref).deals.push({ price: t.price, at: ms(t.month + '-15') || ms(t.created_at), src: '신고' }); }
    for (const l of active) { const k = normRef(l.ref); if (rows.has(k)) rows.get(k).ask.push(l.price); }
    const list = [...rows.values()].map(r => {
      const prices = r.deals.map(d => d.price);
      const avg = Math.round(prices.reduce((a, b) => a + b, 0) / prices.length);
      const retail = median(r.retails);
      const last = r.deals.slice().sort((a, b) => b.at - a.at)[0];
      const askAvg = r.ask.length ? Math.round(r.ask.reduce((a, b) => a + b, 0) / r.ask.length) : null;
      return Object.assign(r, { n: prices.length, nSite: r.deals.filter(d => d.src === '사이트').length, avg, min: Math.min(...prices), max: Math.max(...prices), retail, last, askAvg, p: pct(avg, retail) });
    }).sort((a, b) => (b.p ?? -1e9) - (a.p ?? -1e9));
    const refOpts = window.CATALOG.flatMap(b => (b.models || []).flatMap(m => (m.refs || []).map(r => `<option value="${esc(r.ref)}">${esc(b.brand + ' ' + m.name)}</option>`))).join('');
    $('#app').innerHTML = `
      <h1 class="page-h">국내 실거래 시세</h1>
      <p class="note">컬렉사에서 판매완료된 실제 판매가와 회원이 신고한 실거래가로 만듭니다. 해외 추정가는 넣지 않아요. 지금 판매 중인 호가는 '판매중 평균' 칸에 따로 보여 드려요.</p>
      ${list.length ? `<div style="overflow:auto"><table class="ptable"><thead><tr><th>브랜드 · 모델</th><th>레퍼런스</th><th>거래 건수</th><th>평균 실거래가</th><th>최저~최고</th><th>리테일가</th><th>리테일 대비</th><th>판매중 평균</th><th>최근 거래</th></tr></thead><tbody>
        ${list.map(r => `<tr><td>${esc(r.brand || '')} ${esc(r.model || '')}</td><td>${esc(r.ref)}</td><td class="num">${r.n}<span class="note"> (사이트 ${r.nSite}·신고 ${r.n - r.nSite})</span></td><td class="num"><b>${won(r.avg)}</b></td><td class="num">${won(r.min)}~${won(r.max)}</td><td class="num">${won(r.retail)}</td><td class="num">${pctHtml(r.p, true)}</td><td class="num">${r.askAvg ? won(r.askAvg) : '-'}</td><td>${r.last && r.last.at ? new Date(r.last.at).toLocaleDateString('ko-KR') : '-'}</td></tr>`).join('')}
      </tbody></table></div>` : '<div class="empty">아직 모인 실거래가가 없어요. 첫 거래를 신고해 주세요.</div>'}
      <p class="note">거래 1~2건짜리 시세는 참고용이에요.</p>
      <form class="form" id="tf" style="max-width:none;margin-top:10px" novalidate>
        <h2 style="margin:0 0 4px;font-family:AppleMyungjo,serif;font-weight:600">거래 완료 신고</h2>
        <p class="note">컬렉사 밖(카페·직거래)에서 사고판 가격도 남겨 주세요. 시세가 더 정확해집니다.</p>
        <div class="row3">
          <div class="fld"><label for="tRef">모델번호 <span class="req">*</span></label><input id="tRef" list="allRefs" placeholder="예: 126610LN"><datalist id="allRefs">${refOpts}</datalist></div>
          <div class="fld"><label for="tPrice">실거래가 (만원) <span class="req">*</span></label><input id="tPrice" type="number" min="1"></div>
          <div class="fld"><label for="tMonth">거래한 달 <span class="req">*</span></label><input id="tMonth" type="month" placeholder="2026-11"></div>
        </div>
        <div class="err" id="terr" role="alert"></div>
        <p style="margin-top:14px"><button class="btn gold" type="submit">${S.user ? '신고하기' : '로그인하고 신고하기'}</button></p>
      </form>`;
    $('#tf').onsubmit = async (e) => {
      e.preventDefault();
      if (!S.user) { location.hash = '#/login?next=' + encodeURIComponent('#/price'); return; }
      const ref = $('#tRef').value.trim(), price = Number($('#tPrice').value), month = $('#tMonth').value.trim();
      const hit = findRef(ref);
      if (!hit) { $('#terr').textContent = '목록에 있는 모델번호를 골라 주세요'; return; }
      if (!(price > 0)) { $('#terr').textContent = '실거래가를 숫자로 적어 주세요'; return; }
      if (!/^\d{4}-\d{2}$/.test(month)) { $('#terr').textContent = '거래한 달을 적어 주세요 (예: 2026-11)'; return; }
      const { error } = await sb.from('trades').insert({ ref: hit.ref, price, month });
      if (error) { $('#terr').textContent = errMsg(error); return; }
      toast('실거래가를 신고했어요. 시세에 반영됐어요'); await loadAll(true); viewPrice();
    };
  }

  // ---------- 개인정보·이용 규칙 ----------
  function viewDoc(kind) {
    const privacy = `<h1>개인정보 처리방침</h1>
      <p class="note">시행일 2026년 12월 2일 · 주식회사 디바이오랩스(컬렉사 거래소)</p>
      <h3>1. 수집하는 항목</h3><p>이메일, 닉네임, 비밀번호(암호화되어 저장), 회원 유형. 협력사는 상호와 사업자등록번호. 글을 올리면 글 내용과 사진, 본인이 적은 경우의 연락처·거래 지역.</p>
      <h3>2. 쓰는 목적</h3><p>회원 확인과 로그인, 매물·시세 서비스 제공, 허위·가품 신고 처리와 부정 이용 방지, 협력사 인증.</p>
      <h3>3. 보관 기간</h3><p>탈퇴하면 지체 없이 파기합니다. 다만 신고 처리 기록 등 관계 법령에 따라 보관해야 하는 정보는 그 기간 동안 보관합니다.</p>
      <h3>4. 처리 위탁과 국외 이전</h3><p>회원·매물 정보는 Supabase(데이터 보관·로그인, 서버 위치 일본 도쿄)에, 사이트 화면은 GitHub Pages(미국)에 맡겨 운영합니다.</p>
      <h3>5. 이용자의 권리</h3><p>언제든 내 정보의 열람·정정·삭제·탈퇴를 요청할 수 있어요. 아래 연락처로 알려 주세요.</p>
      <h3>6. 개인정보 보호책임자</h3><p>송대종 · 1551-0289 · dbiolabs@naver.com</p>`;
    const terms = `<h1>이용 규칙</h1>
      <p>1. 컬렉사는 통신판매중개자이며 거래 당사자가 아닙니다. 거래는 판매자와 구매자 사이의 거래이고, 컬렉사는 감정을 직접 하지 않습니다.</p>
      <p>2. 판매된 물건은 바로 판매완료로 바꿔 주세요. 가격·상태가 바뀌면 바로 고쳐 주세요.</p>
      <p>3. 없는 물건을 올린 허위·미끼 매물과 가품 매물은 경고 없이 퇴출합니다. 단, 운영진이 화면 안내용으로 올린 글은 '예시' 표시를 붙이고 시세 계산에서 빼며, 실매물이 충분히 모이면 내립니다.</p>
      <p>4. 연락 방법(전화·카톡·쪽지)은 자유입니다. 거래와 관계없는 개인 연락과 홍보는 금지합니다.</p>
      <p>5. 끌어올리기는 글마다 24시간에 한 번입니다.</p>
      <p>6. 실제 판매가와 거래 완료 신고는 컬렉사 시세가 됩니다. 사실과 다른 가격을 적으면 시세에서 빼고 이용을 제한할 수 있습니다.</p>
      <p>7. 지금은 수수료 없이 모든 기능이 무료입니다. 유료로 바뀌는 기능이 생기면 미리 알려 드립니다.</p>`;
    $('#app').innerHTML = `<div class="form doc">${kind === 'privacy' ? privacy : terms}</div>`;
  }

  // ---------- 상단·라우터 ----------
  function renderMe() {
    const u = me();
    $('#me').innerHTML = S.user
      ? `<a href="#/my">${esc(u ? u.nick : '내 글')}${isPartner(u) ? ' <span class="badge b-dealer">협력사</span>' : ''}</a><button class="btn line small" id="logout" type="button">로그아웃</button>`
      : `<a class="btn line small" href="#/login">로그인</a><a class="btn small" href="#/join">회원가입</a>`;
    $('#logout') && ($('#logout').onclick = async () => { await sb.auth.signOut(); await loadSession(); toast('로그아웃했어요'); route(); });
  }
  const dec = (s) => { try { return decodeURIComponent(s || ''); } catch (e) { return ''; } };
  async function route() {
    const h = location.hash || '#/';
    // 가입 확인 메일 링크로 돌아오면 주소에 토큰이 붙어 온다 → 세션만 받고 로그인 화면 대신 목록으로
    if (/error_description=/.test(h)) {
      const p = new URLSearchParams(h.replace(/^#\/?/, ''));
      history.replaceState(null, '', location.pathname + '#/'); renderMe(); viewLinkError(p.get('error_description')); return;
    }
    if (/access_token=/.test(h)) {
      const recovery = /type=recovery/.test(h); if (recovery) sessionStorage.setItem('cx_recovery', '1');
      await new Promise(r => setTimeout(r, 300)); await loadSession();
      history.replaceState(null, '', location.pathname + (recovery ? '#/reset' : '#/welcome'));
    }
    const [path, qs] = (location.hash || '#/').slice(1).split('?');
    const params = new URLSearchParams(qs || '');
    const next = params.get('next');
    const seg = path.split('/').filter(Boolean);
    document.querySelectorAll('[data-nav]').forEach(a => a.classList.remove('on'));
    const on = (n) => { const a = document.querySelector(`[data-nav="${n}"]`); a && a.classList.add('on'); };
    window.scrollTo(0, 0);
    renderMe();
    try { await loadAll(); } catch (e) { $('#app').innerHTML = `<div class="empty" style="margin-top:30px">데이터를 불러오지 못했어요. 잠시 뒤 새로고침해 주세요. (${esc(errMsg(e))})</div>`; return; }
    const safeNext = next && next.startsWith('#/') ? next : null;
    if (!seg.length) { on('list'); viewList(); }
    else if (seg[0] === 'item') await viewItem(dec(seg[1]));
    else if (seg[0] === 'new') { on('new'); await viewForm(null, params.get('kind')); }
    else if (seg[0] === 'edit') { const id = dec(seg[1]); if (id) await viewForm(id); else location.hash = '#/'; }
    else if (seg[0] === 'login') { if (S.user) location.hash = safeNext || '#/'; else viewLogin('login', safeNext); }
    else if (seg[0] === 'join') viewLogin('join', safeNext);
    else if (seg[0] === 'privacy') viewDoc('privacy');
    else if (seg[0] === 'terms') viewDoc('terms');
    else if (seg[0] === 'forgot') viewMailForm('forgot');
    else if (seg[0] === 'resend') viewMailForm('resend');
    else if (seg[0] === 'confirm') viewConfirm(params.get('th'), params.get('type'));
    else if (seg[0] === 'reset') viewReset();
    else if (seg[0] === 'welcome') { if (S.user) { toast('가입이 끝났어요. 환영해요'); location.hash = '#/'; } else viewLogin('login', null); }
    else if (seg[0] === 'my') viewMy();
    else if (seg[0] === 'price') { on('price'); viewPrice(); }
    else if (seg[0] === 'admin') await viewAdmin();
    else { on('list'); viewList(); }
    renderMe();
  }
  sb.auth.onAuthStateChange((evt) => {
    if (evt === 'PASSWORD_RECOVERY') { sessionStorage.setItem('cx_recovery', '1'); loadSession().then(() => { location.hash = '#/reset'; }); return; }
    if (evt === 'SIGNED_IN' || evt === 'SIGNED_OUT') { loadSession().then(renderMe); }
  });
  window.addEventListener('hashchange', route);
  loadSession().then(route);
})();
