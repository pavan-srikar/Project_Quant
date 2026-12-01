export const LE_BREAKER_PART_4 = `var bool sweptHighM = false
var float sweepLoLvlM = na
var float sweepHiLvlM = na

if not na(lastMPL) and low < lastMPL
    sweepLoLvlM := sweptLowM ? math.min(sweepLoLvlM, low) : low
    sweptLowM := true
if not na(lastMPH) and high > lastMPH
    sweepHiLvlM := sweptHighM ? math.max(sweepHiLvlM, high) : high
    sweptHighM := true

bool sweepOkBullM = not i_mitSweepOn or sweptLowM
bool sweepOkBearM = not i_mitSweepOn or sweptHighM

bool mitCloseUpEdge = close > lastMPH and not (close[1] > lastMPH)
bool mitWickUpEdge  = high > lastMPH and not (high[1] > lastMPH)
bool mssBullMit = i_mitOn and sweepOkBullM and not na(lastMPH) and (i_mitMssClose ? mitCloseUpEdge : mitWickUpEdge)
if mssBullMit and barstate.isconfirmed
    int mdi = f_bullBreaker(i_mitLookMax)
    if mdi >= 0
        float mct = i_mitAnchor == "Candle body" ? math.max(open[mdi], close[mdi]) : high[mdi]
        float mcb = i_mitAnchor == "Candle body" ? math.min(open[mdi], close[mdi]) : low[mdi]
        if mct > mcb
            f_addMitigation(true, mct, mcb, sweepLoLvlM, mdi)
            sweptLowM := false

bool mitCloseDnEdge = close < lastMPL and not (close[1] < lastMPL)
bool mitWickDnEdge  = low < lastMPL and not (low[1] < lastMPL)
bool mssBearMit = i_mitOn and sweepOkBearM and not na(lastMPL) and (i_mitMssClose ? mitCloseDnEdge : mitWickDnEdge)
if mssBearMit and barstate.isconfirmed
    int mui = f_bearBreaker(i_mitLookMax)
    if mui >= 0
        float mct = i_mitAnchor == "Candle body" ? math.max(open[mui], close[mui]) : high[mui]
        float mcb = i_mitAnchor == "Candle body" ? math.min(open[mui], close[mui]) : low[mui]
        if mct > mcb
            f_addMitigation(false, mct, mcb, sweepHiLvlM, mui)
            sweptHighM := false

bool closeUpEdge = close > lastPH and not (close[1] > lastPH)
bool wickUpEdge  = high > lastPH and not (high[1] > lastPH)
bool mssBull = i_brkOn and sweepOkBull and not na(lastPH) and (i_mssClose ? closeUpEdge : wickUpEdge)
if mssBull and barstate.isconfirmed
    int di = f_bullBreaker(i_lookMax)
    if di >= 0
        float ct = i_anchor == "Candle body" ? math.max(open[di], close[di]) : high[di]
        float cb = i_anchor == "Candle body" ? math.min(open[di], close[di]) : low[di]
        if ct > cb
            f_addBreaker(true, ct, cb, sweepLoLvl, di)
            sweptLow := false

bool closeDnEdge = close < lastPL and not (close[1] < lastPL)
bool wickDnEdge  = low < lastPL and not (low[1] < lastPL)
bool mssBear = i_brkOn and sweepOkBear and not na(lastPL) and (i_mssClose ? closeDnEdge : wickDnEdge)
if mssBear and barstate.isconfirmed
    int ui = f_bearBreaker(i_lookMax)
    if ui >= 0
        float ct = i_anchor == "Candle body" ? math.max(open[ui], close[ui]) : high[ui]
        float cb = i_anchor == "Candle body" ? math.min(open[ui], close[ui]) : low[ui]
        if ct > cb
            f_addBreaker(false, ct, cb, sweepHiLvl, ui)
            sweptHigh := false

// ---- order block detection: structure break + displacement
bool obBosBull = i_obOn and not na(lastPH) and close > lastPH and not (close[1] > lastPH)
bool obBosBear = i_obOn and not na(lastPL) and close < lastPL and not (close[1] < lastPL)
float obBody = math.max(math.abs(close - open), math.max(math.abs(close[1] - open[1]), math.abs(close[2] - open[2])))
bool obDispOk = i_obDisp <= 0 or (not na(obBody) and not na(atrVal) and obBody >= i_obDisp * atrVal)
if obBosBull and obDispOk and barstate.isconfirmed
    [obi, obx] = f_bullOB(i_obLook)
    if obi >= 0
        float oct = i_obAnchor == "Candle body" ? math.max(open[obi], close[obi]) : high[obi]
        float ocb = i_obAnchor == "Candle body" ? math.min(open[obi], close[obi]) : low[obi]
        if oct > ocb
            f_addOB(true, oct, ocb, obi, obx, snapSweptLow)
if obBosBear and obDispOk and barstate.isconfirmed
    [obj, obw] = f_bearOB(i_obLook)
    if obj >= 0
        float oct2 = i_obAnchor == "Candle body" ? math.max(open[obj], close[obj]) : high[obj]
        float ocb2 = i_obAnchor == "Candle body" ? math.min(open[obj], close[obj]) : low[obj]
        if oct2 > ocb2
            f_addOB(false, oct2, ocb2, obj, obw, snapSweptHigh)

// =====================================================================
// TRADE CREATION
// =====================================================================
f_newTrade(bool bull, float entry, float sl) =>
    int x1 = bar_index
    int x2 = bar_index + i_zoneExt
    float risk = math.abs(entry - sl)
    line eLn = line.new(x1, entry, x2, entry, color = color.new(color.white, 0), style = line.style_solid, width = 1)
    label eLb = label.new(x2, entry, (bull ? "LONG " : "SHORT ") + str.tostring(math.round_to_mintick(entry)), xloc = xloc.bar_index, style = label.style_label_left, color = color.new(bull ? i_bullBrd : i_bearBrd, 0), textcolor = color.white, size = size.tiny)
    line sLn = line.new(x1, sl, x2, sl, color = color.new(#E24B4A, 0), style = line.style_dashed, width = 1)
    label sLb = label.new(x2, sl, "SL " + str.tostring(math.round_to_mintick(sl)), xloc = xloc.bar_index, style = label.style_label_left, color = color.new(#E24B4A, 20), textcolor = color.white, size = size.tiny)
    array<float> tps = array.new<float>()
    array<line>  tpLn = array.new<line>()
    array<label> tpLb = array.new<label>()
    for n = 1 to i_numTP
        float tp = i_tpMode == "ATR" ? (bull ? entry + atrVal * i_atrMult * n : entry - atrVal * i_atrMult * n) : i_tpMode == "Points" ? (bull ? entry + i_ptStep * n : entry - i_ptStep * n) : (bull ? entry + risk * i_rrStep * n : entry - risk * i_rrStep * n)
        array.push(tps, tp)
        color tpLnCol = i_showTP ? color.new(#1FA85A, 20) : color.new(#1FA85A, 100)
        color tpLbBg  = i_showTP ? color.new(#1FA85A, 30) : color.new(#1FA85A, 100)
        color tpLbTxt = i_showTP ? color.white : color.new(color.white, 100)
        array.push(tpLn, line.new(x1, tp, x2, tp, color = tpLnCol, style = line.style_dashed, width = 1))
        array.push(tpLb, label.new(x2, tp, "TP" + str.tostring(n) + " " + str.tostring(math.round_to_mintick(tp)), xloc = xloc.bar_index, style = label.style_label_left, color = tpLbBg, textcolor = tpLbTxt, size = size.tiny))
    Trade t = Trade.new(bull, entry, sl, tps, eLn, sLn, eLb, sLb, tpLn, tpLb, 0, false, false, bar_index, na)
    array.push(trades, t)
    while array.size(trades) > i_maxTrades
        Trade old = array.shift(trades)
        line.delete(old.eLn)
        line.delete(old.sLn)
        label.delete(old.eLb)
        label.delete(old.sLb)
        int m = array.size(old.tpLn)
        if m > 0
            for q = 0 to m - 1
                line.delete(array.get(old.tpLn, q))
                label.delete(array.get(old.tpLb, q))

// =====================================================================
// TRADE LIFECYCLE
// =====================================================================
f_greyLockTrade(Trade t) =>
    line.set_color(t.eLn, i_doneCol)
    line.set_color(t.sLn, i_doneCol)
    label.set_color(t.eLb, i_doneCol)
    label.set_color(t.sLb, i_doneCol)
    line.set_x2(t.eLn, bar_index)
    line.set_x2(t.sLn, bar_index)
    label.set_x(t.eLb, bar_index)
    label.set_x(t.sLb, bar_index)
    int m = array.size(t.tpLn)
    if m > 0
        for q = 0 to m - 1
            if i_showTP
                line.set_color(array.get(t.tpLn, q), i_doneCol)
                label.set_color(array.get(t.tpLb, q), i_doneCol)
            line.set_x2(array.get(t.tpLn, q), bar_index)
            label.set_x(array.get(t.tpLb, q), bar_index)

int tradeRightX = bar_index + i_zoneExt
int nT = array.size(trades)
if nT > 0
    for i = 0 to nT - 1
        Trade t = array.get(trades, i)
        if not t.done
            line.set_x2(t.eLn, tradeRightX)
            line.set_x2(t.sLn, tradeRightX)
            label.set_x(t.eLb, tradeRightX)
            label.set_x(t.sLb, tradeRightX)
            int mt = array.size(t.tpLn)
            if mt > 0
                for q = 0 to mt - 1
                    line.set_x2(array.get(t.tpLn, q), tradeRightX)
                    label.set_x(array.get(t.tpLb, q), tradeRightX)
            int nh = t.hits
            int ntp = array.size(t.tps)
            if ntp > 0
                for q = 0 to ntp - 1
                    if nh == q
                        float tpq = array.get(t.tps, q)
                        bool reached = t.bull ? high >= tpq : low <= tpq
                        if reached
                            nh := q + 1
                            if i_showTP
                                line.set_color(array.get(t.tpLn, q), i_doneCol)
                                label.set_color(array.get(t.tpLb, q), i_doneCol)
            t.hits := nh
            bool stopped = t.bull ? low <= t.sl : high >= t.sl
            bool won = t.hits >= array.size(t.tps)
            if won
                t.done := true
                t.won  := true
                t.doneBar := bar_index
                f_greyLockTrade(t)
            else if stopped
                t.done := true
                t.won  := false
                t.doneBar := bar_index
                f_greyLockTrade(t)
        array.set(trades, i, t)

if i_tpMaxAge > 0
    int nT2 = array.size(trades)
    if nT2 > 0
        for i = nT2 - 1 to 0
            Trade t = array.get(trades, i)
            if t.done and not na(t.doneBar) and (bar_index - t.doneBar) > i_tpMaxAge
                line.delete(t.eLn)
                line.delete(t.sLn)
                label.delete(t.eLb)
                label.delete(t.sLb)
                int m2 = array.size(t.tpLn)
                if m2 > 0
                    for q = 0 to m2 - 1
                        line.delete(array.get(t.tpLn, q))
                        label.delete(array.get(t.tpLb, q))
                array.remove(trades, i)

// =====================================================================
// ZONE UPDATE
// =====================================================================
var string lastSig = ""
var bool   buyNow  = false
var bool   sellNow = false
var bool   uniBuy  = false
var bool   uniSell = false
buyNow  := false
sellNow := false
uniBuy  := false
uniSell := false

int rightX = bar_index + i_zoneExt
bool cdOk = not i_cdOn or na(lastTrigBar) or (bar_index - lastTrigBar) >= i_cd

int nB = array.size(brks)
if nB > 0
    for i = 0 to nB - 1
        Breaker b = array.get(brks, i)
        if b.valid
            if not na(b.bx)
                box.set_right(b.bx, rightX)
            if not na(b.ce)
                line.set_x2(b.ce, rightX)
            if not na(b.reapBx)
                box.set_right(b.reapBx, rightX)
            bool invBull = i_invMode == "Swing extreme" and not na(b.swing) ? close < b.swing : close < b.bot
            bool invBear = i_invMode == "Swing extreme" and not na(b.swing) ? close > b.swing : close > b.top
            bool aged = i_zoneMaxAge > 0 and (bar_index - b.bornBar) > i_zoneMaxAge
            if (b.bull and invBull) or aged
                b.valid := false
                if not na(b.bx)
                    box.delete(b.bx)
                if not na(b.ce)
                    line.delete(b.ce)
                if not na(b.lb)
                    label.delete(b.lb)
                if not na(b.reapBx)
                    box.delete(b.reapBx)
            else if not b.bull and invBear
                b.valid := false
                if not na(b.bx)
                    box.delete(b.bx)
                if not na(b.ce)
                    line.delete(b.ce)
                if not na(b.lb)
                    label.delete(b.lb)
                if not na(b.reapBx)
                    box.delete(b.reapBx)
            else
                if f_testZone(b)
                    f_applyTests(b)
                if not b.armed and i_rearm
                    if (b.bull and close > b.top) or (not b.bull and close < b.bot)
                        b.armed := true
                int maxFires = i_rearm ? i_maxFires : 1
                bool canFire = b.armed and b.fires < maxFires
                bool useReaper = i_reapPriority and b.reaper and not na(b.reapTop) and not na(b.reapBot)
                bool usePocket = not useReaper and b.uni and i_uniEntry == "Overlap pocket" and not na(b.pkTop) and not na(b.pkBot)
                float useTop = useReaper ? b.reapTop : usePocket ? b.pkTop : b.top
                float useBot = useReaper ? b.reapBot : usePocket ? b.pkBot : b.bot
                bool inZone = i_retest == "Wick touch" ? (low <= useTop and high >= useBot) : (close <= useTop and close >= useBot)
                bool passFilter = i_filter == "Show all" or b.uni
                if canFire and inZone and passFilter and cdOk
                    if b.bull and i_buyOn
                        b.trig  := true
                        b.armed := false
                        b.fires := b.fires + 1
                        float entry = close
                        float sl = useBot - i_slBuf
                        f_newTrade(true, entry, sl)
                        buyNow := true
                        uniBuy := b.uni
                        lastTrigBar := bar_index
                        lastSig := (useReaper ? "BUY * REAPER @ " : b.uni ? "BUY * UNICORN @ " : "BUY @ ") + str.tostring(math.round_to_mintick(entry))
                    else if not b.bull and i_sellOn
                        b.trig  := true
                        b.armed := false
                        b.fires := b.fires + 1
                        float entry = close
                        float sl = useTop + i_slBuf`;
