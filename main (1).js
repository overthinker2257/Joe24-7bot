const { Telegraf } = require("telegraf");
const fetch = require("node-fetch");

const BOT_TOKEN = "8745280444:AAH2MRk097gFb8_vSYGUMFmlc8EB33j6qEc";
const CHAT_ID = "-1003815849271";
const WIN_STICKER = "CAACAgUAAxkBAAEQ4JJp05F3d3GGhSFLz9FGmvKujPZ-aAAC7xMAAp8_2VZiQWf6f3O05DsE";
const NUM_STICKER = "CAACAgUAAxkBAAEQwVBptnTvxpiq-ivF1Fr6Y3k8pfrH9AACERkAAqBZoVbtx3BiOZCU4ToE";
const HISTORY_API = "https://draw.ar-lottery01.com/WinGo/WinGo_1M/GetHistoryIssuePage.json";
const SIZE_CONF_THRESHOLD = 62;
const SIZE_CONF_RECOVER = 67;

const bot = new Telegraf(BOT_TOKEN);

let lastSentPeriod = null;
let waitingResult = false;
let predictedPeriod = null;
let predictedSize = null;
let predictedColour = null;
let predictedNumber = null;
let predictionCount = 0;
let totalWins = 0;
let totalLosses = 0;
let predictionHistory = [];
let continuousLoss = 0;
let lastPredictedNums = [];
let colourMode = false;
let activePattern = "Default";
let patternRecord = {};
let lastSizePreds = [];
let lastColourPreds = [];
let profitTracker = {
  total: 0, wins: 0, losses: 0,
  curStreak: 0, bestStreak: 0,
  curLossStreak: 0, worstLoss: 0, points: 0
};

function getBigSmall(n) { return n >= 5 ? "BIG" : "SMALL"; }
function getColour(n) { return n % 2 === 0 ? "RED" : "GREEN"; }
function getLast5(p) { const s = String(p); return s.length >= 5 ? s.slice(-5) : s; }
function randInt(min, max) { return Math.floor(Math.random() * (max - min + 1)) + min; }

async function safeSendMessage(text) {
  try { await bot.telegram.sendMessage(CHAT_ID, text); }
  catch (e) { console.log("TG:", e.message); }
}

async function safeSendSticker(s) {
  try { await bot.telegram.sendSticker(CHAT_ID, s); }
  catch (e) { console.log("SK:", e.message); }
}

function detectSizePattern(history) {
  if (history.length < 2) return "Default Pattern";
  const sides = history.slice(0, 20).map(h => getBigSmall(parseInt(h.number)));
  let streak = 1, cur = sides[0];
  for (let i = 1; i < sides.length; i++) {
    if (sides[i] === cur) streak++;
    else break;
  }
  if (streak >= 5) return "Five in a Row " + cur;
  if (streak === 4) return "Quadruple " + cur;
  if (streak === 3) return "Triple " + cur;
  if (streak === 2) return "Double " + cur;

  const prevSide = sides[streak] || null;
  let prevStreak = 0;
  if (prevSide) {
    for (let i = streak; i < sides.length; i++) {
      if (sides[i] === prevSide) prevStreak++;
      else break;
    }
  }
  if (prevStreak >= 5 && cur !== prevSide) return "Extreme Streak Reversal";
  if (prevStreak >= 3 && cur !== prevSide) return "Long Streak Reversal";
  if (prevStreak >= 2 && cur !== prevSide) return prevSide + " Reversal";
  if (prevStreak === 1 && cur !== prevSide) return cur + " Reversal";

  if (sides.length >= 10) {
    const b10 = sides.slice(0,10).filter(s=>s==="BIG").length;
    const s10 = 10 - b10;
    if (b10 >= 9) return "Extreme BIG Dominance";
    if (s10 >= 9) return "Extreme SMALL Dominance";
    if (b10 >= 8) return "Heavy BIG Dominance";
    if (s10 >= 8) return "Heavy SMALL Dominance";
    if (b10 >= 7) return "BIG Dominance";
    if (s10 >= 7) return "SMALL Dominance";
  }
  if (sides.length >= 8) {
    let alt = 0;
    for (let i = 0; i < 7; i++) if (sides[i] !== sides[i+1]) alt++;
    if (alt === 7) return "Perfect Alternating";
    if (alt >= 6) return "Triple Alternating";
    if (alt >= 5) return "Double Alternating";
    if (alt >= 4) return "Alternating";
  }
  if (sides.length >= 6) {
    if ([0,1,2,3,4,5].every(i => sides[i] === (i%2===0?"BIG":"SMALL"))) return "Zigzag";
    if ([0,1,2,3,4,5].every(i => sides[i] === (i%2===0?"SMALL":"BIG"))) return "Reverse Zigzag";
  }
  if (sides.length >= 15) {
    const b15 = sides.slice(0,15).filter(s=>s==="BIG").length;
    const s15 = 15 - b15;
    if (b15 >= 14) return "Ultra Dragon BIG";
    if (b15 >= 12) return "Mega Dragon BIG";
    if (b15 >= 10) return "Dragon BIG";
    if (s15 >= 14) return "Ultra Dragon SMALL";
    if (s15 >= 12) return "Mega Dragon SMALL";
    if (s15 >= 10) return "Dragon SMALL";
  }
  if (predictionHistory.length > 0) {
    if (continuousLoss >= 3) return "Consecutive Loss Recovery";
    if (continuousLoss >= 2) return "Recovery Mode";
    if (predictionHistory[0].status === "LOSS") return "After Loss Recovery";
  }
  if (sides.length >= 8) {
    const h1 = sides.slice(0,4), h2 = sides.slice(4,8);
    if (JSON.stringify(h1) === JSON.stringify([...h2].reverse())) return "Mirror Pattern";
    if (h1.every((v,i) => v !== h2[i])) return "Opposite Pattern";
  }
  if (predictionHistory.length >= 2) {
    const p0 = predictionHistory[0], p1 = predictionHistory[1];
    if (p0.status==="WIN" && p1.status==="WIN") return "Follow Pattern";
    if (p0.status==="WIN" && p1.status==="LOSS") return "Skip Pattern";
  }
  if (sides.length >= 10 && Math.abs(sides.slice(0,10).filter(s=>s==="BIG").length - 5) <= 1) return "Neutral Trend";
  return cur;
}

function detectColourPattern(history) {
  if (history.length < 2) return "Default Colour Pattern";
  const colours = history.slice(0,20).map(h => getColour(parseInt(h.number)));
  const nums = history.slice(0,20).map(h => parseInt(h.number));
  let streak = 1, cur = colours[0];
  for (let i = 1; i < colours.length; i++) {
    if (colours[i] === cur) streak++;
    else break;
  }
  if (streak >= 5) return "Five in a Row " + cur;
  if (streak === 4) return "Quadruple " + cur;
  if (streak === 3) return "Triple " + cur;
  if (streak === 2) return "Double " + cur;

  const prevCol = colours[streak] || null;
  let prevStr = 0;
  if (prevCol) {
    for (let i = streak; i < colours.length; i++) {
      if (colours[i] === prevCol) prevStr++;
      else break;
    }
  }
  if (prevStr >= 5 && cur !== prevCol) return "Extreme Streak Reversal " + cur;
  if (prevStr >= 3 && cur !== prevCol) return "Long Streak Reversal " + cur;
  if (prevStr >= 2 && cur !== prevCol) return prevCol + " Reversal";
  if (prevStr === 1 && cur !== prevCol) return cur + " Reversal";

  if (colours.length >= 10) {
    const r10 = colours.slice(0,10).filter(c=>c==="RED").length;
    const g10 = 10 - r10;
    if (r10 >= 9) return "Extreme RED Dominance";
    if (g10 >= 9) return "Extreme GREEN Dominance";
    if (r10 >= 8) return "Heavy RED Dominance";
    if (g10 >= 8) return "Heavy GREEN Dominance";
    if (r10 >= 7) return "RED Dominance";
    if (g10 >= 7) return "GREEN Dominance";
  }
  if (colours.length >= 8) {
    let alt = 0;
    for (let i = 0; i < 7; i++) if (colours[i] !== colours[i+1]) alt++;
    if (alt === 7) return "Perfect Alternating";
    if (alt >= 6) return "Triple Alternating Colours";
    if (alt >= 5) return "Double Alternating Colours";
    if (alt >= 4) return "Alternating RED GREEN";
  }
  if (colours.length >= 15) {
    const r15 = colours.slice(0,15).filter(c=>c==="RED").length;
    const g15 = 15 - r15;
    if (r15 >= 14) return "Ultra Dragon RED";
    if (r15 >= 12) return "Mega Dragon RED";
    if (r15 >= 10) return "Dragon RED";
    if (g15 >= 14) return "Ultra Dragon GREEN";
    if (g15 >= 12) return "Mega Dragon GREEN";
    if (g15 >= 10) return "Dragon GREEN";
  }
  if (nums.length >= 10) {
    const ev = nums.slice(0,10).filter(n=>n%2===0).length;
    if (ev >= 8) return "Even Number Pattern (RED)";
    if ((10-ev) >= 8) return "Odd Number Pattern (GREEN)";
  }
  if (colours.length >= 10 && Math.abs(colours.slice(0,10).filter(c=>c==="RED").length - 5) <= 1) return "Neutral Colour Trend";
  return cur;
}

function patternWisePrediction(history, pattern) {
  const sides = history.slice(0,20).map(h => getBigSmall(parseInt(h.number)));
  const colours = history.slice(0,20).map(h => getColour(parseInt(h.number)));
  const p = pattern.toLowerCase();
  const oppS = sides[0] === "BIG" ? "SMALL" : "BIG";
  const oppC = colours[0] === "RED" ? "GREEN" : "RED";
  if (p.includes("reversal"))      return [oppS, oppC];
  if (p.includes("dragon"))        return [sides[0], colours[0]];
  if (p.includes("five in a row")) return [sides[0], colours[0]];
  if (p.includes("quadruple"))     return [sides[0], colours[0]];
  if (p.includes("triple"))        return [sides[0], colours[0]];
  if (p.includes("double"))        return [sides[0], colours[0]];
  if (p.includes("big dominance")) return ["BIG", colours[0]];
  if (p.includes("small dominance")) return ["SMALL", colours[0]];
  if (p.includes("red dominance")) return [sides[0], "RED"];
  if (p.includes("green dominance")) return [sides[0], "GREEN"];
  if (p.includes("alternating"))   return [oppS, oppC];
  if (p.includes("zigzag"))        return [oppS, colours[0]];
  if (p.includes("recovery"))      return [oppS, oppC];
  if (p.includes("loss"))          return [oppS, oppC];
  if (p.includes("even"))          return [sides[0], "RED"];
  if (p.includes("odd"))           return [sides[0], "GREEN"];
  if (p.includes("mirror"))        return [sides[0], colours[0]];
  if (p.includes("opposite"))      return [oppS, oppC];
  if (p.includes("follow"))        return [sides[0], colours[0]];
  if (p.includes("skip"))          return [oppS, colours[0]];
  if (p.includes("neutral")) {
    const b10 = sides.slice(0,10).filter(s=>s==="BIG").length;
    return [b10 >= 5 ? "BIG" : "SMALL", colours[0]];
  }
  const b10 = sides.slice(0,10).filter(s=>s==="BIG").length;
  const r10 = colours.slice(0,10).filter(c=>c==="RED").length;
  return [b10 >= 5 ? "BIG" : "SMALL", r10 >= 5 ? "RED" : "GREEN"];
}

function collectVotes(history) {
  const sides = history.slice(0,20).map(h => getBigSmall(parseInt(h.number)));
  const colours = history.slice(0,20).map(h => getColour(parseInt(h.number)));
  const nums = history.slice(0,20).map(h => parseInt(h.number));
  const sv = { BIG: 0, SMALL: 0 };
  const cv = { RED: 0, GREEN: 0 };

  const b6 = sides.slice(0,6).filter(s=>s==="BIG").length;
  if (b6 >= 4) sv["BIG"] += 2;
  else if (b6 <= 2) sv["SMALL"] += 2;
  else sv[sides[0]] += 1;

  let streak = 1, cur = sides[0];
  for (let i = 1; i < sides.length; i++) {
    if (sides[i] === cur) streak++;
    else break;
  }
  if (streak >= 4) sv[cur === "BIG" ? "SMALL" : "BIG"] += 3;
  else if (streak === 3) sv[cur] += 2;
  else sv[cur] += 1;

  const sp = detectSizePattern(history);
  const cp = detectColourPattern(history);
  const [ps, pc] = patternWisePrediction(history, sp);
  sv[ps] += 4; cv[pc] += 4;

  let wB = 0, wS = 0;
  sides.slice(0,8).forEach((s,i) => { if (s==="BIG") wB += (8-i); else wS += (8-i); });
  sv[wB > wS ? "BIG" : "SMALL"] += 2;

  if (sides.length >= 10) {
    const ma5  = sides.slice(0,5).filter(s=>s==="BIG").length / 5;
    const ma10 = sides.slice(0,10).filter(s=>s==="BIG").length / 10;
    if (ma5 > ma10 && ma5 > 0.5) sv["BIG"] += 2;
    else if (ma5 < ma10 && ma5 < 0.5) sv["SMALL"] += 2;
    else sv[sides[0]] += 1;
  }

  if (sides.length >= 10) {
    const tr = { BB:0, BS:0, SB:0, SS:0 };
    for (let i = 0; i < sides.length-1; i++) {
      const k = sides[i][0] + sides[i+1][0];
      if (k in tr) tr[k]++;
    }
    if (sides[0]==="BIG") sv[tr.BB >= tr.BS ? "BIG" : "SMALL"] += 2;
    else sv[tr.SS >= tr.SB ? "SMALL" : "BIG"] += 2;
  }

  if (sides.length >= 8) {
    const c1 = sides.slice(0,4).filter(s=>s==="BIG").length;
    const c2 = sides.slice(4,8).filter(s=>s==="BIG").length;
    if (c1 > c2) sv["BIG"] += 1;
    else if (c1 < c2) sv["SMALL"] += 1;
    else sv[sides[0]] += 1;
  }

  const n20 = Math.min(20, sides.length);
  const pct = sides.slice(0,n20).filter(s=>s==="BIG").length / n20;
  if (pct > 0.65) sv["SMALL"] += 2;
  else if (pct < 0.35) sv["BIG"] += 2;
  else sv[pct >= 0.5 ? "BIG" : "SMALL"] += 1;

  if (sides.length >= 10) {
    const b10 = sides.slice(0,10).filter(s=>s==="BIG").length;
    if (b10 >= 8) sv["BIG"] += 2;
    else if (b10 <= 2) sv["SMALL"] += 2;
  }

  if (sides.length >= 4) {
    let a4 = 0;
    for (let i = 0; i < 3; i++) if (sides[i] !== sides[i+1]) a4++;
    if (a4 === 3) sv[sides[0]==="BIG" ? "SMALL" : "BIG"] += 2;
  }

  if (continuousLoss >= 1) {
    const fs = sides[0]==="BIG" ? "SMALL" : "BIG";
    const fc = colours[0]==="RED" ? "GREEN" : "RED";
    sv[fs] += (3 + continuousLoss);
    cv[fc] += (3 + continuousLoss);
  }

  let cstreak = 1, ccur = colours[0];
  for (let i = 1; i < colours.length; i++) {
    if (colours[i] === ccur) cstreak++;
    else break;
  }
  if (cstreak >= 4) cv[ccur==="RED" ? "GREEN" : "RED"] += 3;
  else if (cstreak >= 2) cv[ccur] += 2;
  else cv[ccur] += 1;

  let wR = 0, wG = 0;
  colours.slice(0,8).forEach((c,i) => { if (c==="RED") wR += (8-i); else wG += (8-i); });
  cv[wR > wG ? "RED" : "GREEN"] += 2;

  const ev = nums.slice(0,10).filter(n=>n%2===0).length;
  cv[ev > (10-ev) ? "GREEN" : "RED"] += 1;

  if (colours.length >= 10) {
    const cma5  = colours.slice(0,5).filter(c=>c==="RED").length / 5;
    const cma10 = colours.slice(0,10).filter(c=>c==="RED").length / 10;
    if (cma5 > cma10 && cma5 > 0.5) cv["RED"] += 2;
    else if (cma5 < cma10 && cma5 < 0.5) cv["GREEN"] += 2;
  }

  const [, cpred] = patternWisePrediction(history, cp);
  cv[cpred] += 3;

  if (colours.length >= 10) {
    const ctr = { RR:0, RG:0, GR:0, GG:0 };
    for (let i = 0; i < colours.length-1; i++) {
      const k = colours[i][0] + colours[i+1][0];
      if (k in ctr) ctr[k]++;
    }
    if (colours[0]==="RED") cv[ctr.RR>=ctr.RG ? "RED" : "GREEN"] += 2;
    else cv[ctr.GG>=ctr.GR ? "GREEN" : "RED"] += 2;
  }

  const ts  = sv.BIG + sv.SMALL;
  const tc_ = cv.RED + cv.GREEN;
  const sizeConf   = ts  > 0 ? Math.floor(Math.max(sv.BIG,sv.SMALL) / ts  * 100) : 50;
  const colourConf = tc_ > 0 ? Math.floor(Math.max(cv.RED,cv.GREEN) / tc_ * 100) : 50;
  return [sv.BIG >= sv.SMALL ? "BIG" : "SMALL", cv.RED >= cv.GREEN ? "RED" : "GREEN", sizeConf, colourConf];
}

function antiRepeatCheck(result, lastPreds, history, mode) {
  if (lastPreds.length < 3) return result;
  if (!lastPreds.slice(-3).every(p => p === result)) return result;
  const sides = history.slice(0,5).map(h => getBigSmall(parseInt(h.number)));
  const colours = history.slice(0,5).map(h => getColour(parseInt(h.number)));
  if (mode === "SIZE") {
    const actualBig = sides.filter(s=>s==="BIG").length;
    return result==="BIG" ? (actualBig>=3?"BIG":"SMALL") : (actualBig<=2?"SMALL":"BIG");
  } else {
    const actualRed = colours.filter(c=>c==="RED").length;
    return result==="RED" ? (actualRed>=3?"RED":"GREEN") : (actualRed<=2?"GREEN":"RED");
  }
}

function getSmartNumber(predictSide, predictColour, history) {
  const pool = colourMode
    ? [0,1,2,3,4,5,6,7,8,9].filter(n => getColour(n) === predictColour)
    : (predictSide==="BIG" ? [5,6,7,8,9] : [0,1,2,3,4]);
  const histNums = history.slice(0,20).map(h => parseInt(h.number));
  const gaps = {};
  pool.forEach(n => { gaps[n] = histNums.includes(n) ? histNums.indexOf(n) : 999; });
  const maxGap = Math.max(...Object.values(gaps));
  let cands = pool.filter(n => gaps[n] === maxGap);
  let num = cands[0];
  if (lastPredictedNums.includes(num)) {
    const alt = pool.filter(n => !lastPredictedNums.includes(n));
    if (alt.length > 0) num = alt[Math.floor(Math.random()*alt.length)];
  }
  lastPredictedNums.push(num);
  if (lastPredictedNums.length > 3) lastPredictedNums.shift();
  return num;
}

function finalDecision(history) {
  let [voteSize, voteColour, sizeConf, colourConf] = collectVotes(history);
  const sp = detectSizePattern(history);
  if (continuousLoss >= 1) {
    const [ps, pc] = patternWisePrediction(history, sp);
    voteSize = ps; voteColour = pc;
    sizeConf   = Math.max(50, sizeConf   - continuousLoss * 5);
    colourConf = Math.max(50, colourConf - continuousLoss * 3);
  }
  if (!colourMode) {
    if (sizeConf < SIZE_CONF_THRESHOLD) colourMode = true;
  } else {
    if (sizeConf >= SIZE_CONF_RECOVER) colourMode = false;
  }
  if (colourMode) voteColour = antiRepeatCheck(voteColour, lastColourPreds, history, "COLOUR");
  else voteSize = antiRepeatCheck(voteSize, lastSizePreds, history, "SIZE");
  lastSizePreds.push(voteSize);
  if (lastSizePreds.length > 5) lastSizePreds.shift();
  lastColourPreds.push(voteColour);
  if (lastColourPreds.length > 5) lastColourPreds.shift();
  let histBonus = 0;
  if (predictionHistory.length >= 3) {
    const w3 = predictionHistory.slice(0,3).filter(p=>p.status==="WIN").length;
    histBonus = (w3 - 1) * 5;
  }
  const baseConf = colourMode ? colourConf : sizeConf;
  const finalConf = Math.min(95, Math.max(52, baseConf + histBonus + randInt(-5, 7)));
  const mode = colourMode ? "COLOUR" : "SIZE";
  return [voteSize, voteColour, sp, finalConf, mode];
}

function updateProfit(isWin) {
  const pt = profitTracker; pt.total++;
  if (isWin) {
    pt.wins++; pt.curStreak++; pt.curLossStreak = 0; pt.points++;
    if (pt.curStreak > pt.bestStreak) pt.bestStreak = pt.curStreak;
  } else {
    pt.losses++; pt.curLossStreak++; pt.curStreak = 0; pt.points--;
    if (pt.curLossStreak > pt.worstLoss) pt.worstLoss = pt.curLossStreak;
  }
}

async function fetchHistory() {
  try {
    const res = await fetch(HISTORY_API);
    if (!res.ok) return null;
    return await res.json();
  } catch { return null; }
}

async function checkResult() {
  if (!waitingResult) return;
  const data = await fetchHistory();
  if (!data) return;
  const history = data.data.list;
  const latest = history[0];
  if (String(latest.issueNumber) !== predictedPeriod) return;
  const actualNum    = parseInt(latest.number);
  const actualSize   = getBigSmall(actualNum);
  const actualColour = getColour(actualNum);
  const sizeWin   = actualSize   === predictedSize;
  const colourWin = actualColour === predictedColour;
  const numberWin = actualNum    === predictedNumber;
  const isWin = sizeWin || colourWin || numberWin;
  updateProfit(isWin);
  if (isWin) {
    totalWins++; continuousLoss = 0;
    // colourMode NOT reset here — finalDecision handles switch based on confidence
  } else {
    totalLosses++; continuousLoss++;
  }
  if (!patternRecord[activePattern]) patternRecord[activePattern] = { wins:0, losses:0 };
  if (isWin) patternRecord[activePattern].wins++;
  else patternRecord[activePattern].losses++;
  predictionHistory.unshift({
    period: predictedPeriod, predSize: predictedSize,
    predColour: predictedColour, predNumber: predictedNumber,
    actualNum, actualSize, actualColour,
    sizeWin, colourWin, numberWin,
    status: isWin ? "WIN" : "LOSS"
  });
  if (sizeWin || colourWin) {
    await safeSendSticker(WIN_STICKER);
    const parts = [];
    if (sizeWin)   parts.push(actualSize);
    if (colourWin) parts.push(actualColour);
    await safeSendMessage("✅ " + parts.join(" | "));
  }
  if (numberWin) {
    await safeSendSticker(NUM_STICKER);
    await safeSendMessage("🎯 " + actualNum);
  }
  if (!isWin) await safeSendMessage("❌ " + actualSize + " | " + actualColour + " | " + actualNum);
  waitingResult = false;
}

async function runLoop() {
  await safeSendMessage("🤖 overthinkerVIP BOT LIVE\n📊 Auto Size + Colour | Anti-Repeat | Pattern Engine");
  while (true) {
    await checkResult();
    const data = await fetchHistory();
    if (!data) { await sleep(4000); continue; }
    const history = data.data.list;
    const nextPeriod = String(parseInt(history[0].issueNumber) + 1);
    if (nextPeriod !== lastSentPeriod && !waitingResult) {
      const [predSize, predColour, pattern, confidence, mode] = finalDecision(history);
      const num = getSmartNumber(predSize, predColour, history);
      predictedPeriod  = nextPeriod;
      predictedSize    = predSize;
      predictedColour  = predColour;
      predictedNumber  = num;
      waitingResult    = true;
      lastSentPeriod   = nextPeriod;
      predictionCount++;
      activePattern    = pattern;
      if (!patternRecord[pattern]) patternRecord[pattern] = { wins:0, losses:0 };
      const predictLine = mode === "SIZE"
        ? "🛡 " + predSize + " " + num
        : "🎨 " + predColour + " " + num;
      const msg = "🎁 OVERTHINKER VIP PREDICTION 🎉\n\n🆔 " + getLast5(nextPeriod) + "\n\n" + predictLine + "\n🎯 " + confidence + "%";
      await safeSendMessage(msg);
    }
    await sleep(4000);
  }
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

runLoop().catch(console.error);
