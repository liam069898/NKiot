// --- 9. REPORTS CONTROLLER & ANALYTICS ---
let currentReportTab = 'sales';

function switchReportTab(tab) {
    currentReportTab = tab;
    ['sales', 'pnl', 'products', 'cashflow', 'inventory'].forEach((t) => {
        const btn = document.getElementById(`rep-tab-${t}`);
        if (!btn) return;
        if (t === tab) {
            btn.className =
                'rep-tab-btn px-3 py-1 rounded-[6px] transition-all bg-[#FFF6EE] text-[#E04F16] font-bold whitespace-nowrap';
        } else {
            btn.className =
                'rep-tab-btn px-3 py-1 rounded-[6px] transition-all text-[#646B72] hover:text-[#092C4C] font-semibold whitespace-nowrap';
        }
    });

    const searchInput = document.getElementById('rep-table-search');
    if (searchInput) searchInput.value = '';

    renderReports();
}

function updateKpiCard(index, icon, label, val, subHtml, iconClasses) {
    const iconEl = document.getElementById(`rep-kpi-icon-${index}`);
    const labelEl = document.getElementById(`rep-kpi-label-${index}`);
    const subEl = document.getElementById(`rep-kpi-sub-${index}`);

    if (iconEl) {
        iconEl.textContent = icon;
        if (iconClasses) iconEl.className = 'hidden';
    }
    if (labelEl) labelEl.textContent = label;
    if (subEl) subEl.innerHTML = subHtml;

    if (index === 1) {
        const el = document.getElementById('rep-total-revenue');
        if (el) el.textContent = val;
    } else if (index === 2) {
        const el = document.getElementById('rep-gross-profit');
        if (el) el.textContent = val;
    } else if (index === 3) {
        const el = document.getElementById('rep-kpi-val-3');
        if (el) el.textContent = val;
    } else if (index === 4) {
        const el = document.getElementById('rep-inventory-val');
        if (el) el.textContent = val;
    }
}

function bindReportChartDetails(container) {
    const detail = document.getElementById(`${container.id}-detail`);
    if (!detail) return;
    const points = [...container.querySelectorAll('[data-report-point]')];
    detail.textContent = points.length ? 'Chọn một cột để xem số liệu chi tiết.' : '';
    points.forEach((point) => {
        point.setAttribute('role', 'button');
        point.setAttribute('aria-label', point.dataset.pointDetail);
        point.setAttribute('aria-pressed', 'false');
        point.classList.add('focus-visible:ring-2', 'focus-visible:ring-[#FE9F43]');
        point.onclick = () => {
            points.forEach((p) => p.setAttribute('aria-pressed', String(p === point)));
            detail.textContent = point.dataset.pointDetail;
        };
        point.onkeydown = (event) => {
            if (!['Enter', ' '].includes(event.key)) return;
            event.preventDefault();
            point.click();
        };
    });
}

function niceReportChartScale(rawMax) {
    if (!rawMax || rawMax <= 0) return 4000000;
    const stepRaw = rawMax / 4;
    const mag = Math.pow(10, Math.floor(Math.log10(stepRaw)));
    const norm = stepRaw / mag;
    const niceNorm = norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10;
    return niceNorm * mag * 4;
}

function formatReportAxisVal(val) {
    const abs = Math.abs(val || 0);
    const sign = val < 0 ? '-' : '';
    if (abs === 0) return '0';
    if (abs >= 1000000000) return `${sign}${(abs / 1000000000).toFixed(1).replace(/\.0$/, '')} tỷ`;
    if (abs >= 1000000) return `${sign}${(abs / 1000000).toFixed(1).replace(/\.0$/, '')} tr`;
    if (abs >= 1000) return `${sign}${(abs / 1000).toFixed(0)}k`;
    return `${sign}${Math.round(abs)}`;
}

function renderReportGridlinesHtml(ticks, hasNegative) {
    return ticks
        .map((tick, idx) => {
            const isZero = tick === 0;
            const isLast = idx === ticks.length - 1;
            const lineCls =
                isZero || (isLast && !hasNegative)
                    ? 'border-b border-[#E6EAED]'
                    : 'border-b border-dashed border-[#E6EAED]';
            return `<div class="relative flex items-center w-full ${lineCls} h-0"><span class="absolute -left-14 -top-2 w-12 text-right text-[10.5px] font-medium text-[#646B72] tabular-nums leading-tight whitespace-nowrap">${formatReportAxisVal(tick)}</span></div>`;
        })
        .join('');
}

function renderDualBarChart(containerId, items, label1, color1, label2, color2) {
    const container = document.getElementById(containerId);
    if (!container) return;
    if (!items || items.length === 0) {
        container.innerHTML = renderHTML`
            <div class="h-full w-full flex flex-col items-center justify-center text-[#646B72] py-6">
                <svg class="w-8 h-8 mb-1.5 text-[#CBD5E1]" fill="none" stroke="currentColor" stroke-width="1.5" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M3 3v18h18M7 16v-4m4 4V8m4 8v-6m4 6v-9"/></svg>
                <span class="text-[12px] font-medium">Chưa có dữ liệu giao dịch trong khoảng thời gian này</span>
            </div>
        `;
        bindReportChartDetails(container);
        return;
    }

    const allVals = [];
    items.forEach((it) => {
        if (it.val1 != null && !isNaN(it.val1)) allVals.push(Number(it.val1));
        if (it.val2 != null && !isNaN(it.val2)) allVals.push(Number(it.val2));
    });

    const maxPositive = Math.max(0, ...allVals.filter((v) => v > 0));
    const maxNegative = Math.max(0, ...allVals.filter((v) => v < 0).map((v) => Math.abs(v)));
    const hasNegative = maxNegative > 0;
    const hasPositive = maxPositive > 0;

    const scalePos = niceReportChartScale(maxPositive);
    const scaleNeg = niceReportChartScale(maxNegative);
    let posZonePct = 50;
    let negZonePct = 50;

    if (hasPositive && hasNegative) {
        const totalSpan = scalePos + scaleNeg;
        posZonePct = Math.max(25, Math.min(75, Math.round((scalePos / totalSpan) * 100)));
        negZonePct = 100 - posZonePct;
    }

    const gridTicks =
        hasPositive && hasNegative
            ? [scalePos, scalePos / 2, 0, -scaleNeg / 2, -scaleNeg]
            : hasNegative && !hasPositive
              ? [0, -scaleNeg * 0.25, -scaleNeg * 0.5, -scaleNeg * 0.75, -scaleNeg]
              : [scalePos, scalePos * 0.75, scalePos * 0.5, scalePos * 0.25, 0];

    const c1 = color1 || 'bg-[#FE9F43]';
    const c2 = color2 || 'bg-[#0E9384]';

    const dualColWidthCls =
        items.length <= 6 ? 'min-w-[64px] max-w-[136px]' : 'min-w-[44px] max-w-[76px]';

    const columnsHtml = items
        .map((it) => {
            const v1 = it.val1 != null && !isNaN(it.val1) ? Number(it.val1) : null;
            const v2 = it.val2 != null && !isNaN(it.val2) ? Number(it.val2) : null;

            const v1Tip =
                v1 == null ? 'Không có số liệu' : `${formatVND(v1)} đ${v1 < 0 ? ' (Âm)' : ''}`;
            const v2Tip =
                it.val2 == null
                    ? 'Thiếu giá vốn lịch sử'
                    : `${formatVND(v2)} đ${v2 != null && v2 < 0 ? ' (Lỗ)' : ''}`;

            let barsHtml = '';
            if (hasPositive && hasNegative) {
                const h1Pos =
                    v1 != null && v1 > 0
                        ? Math.min(100, Math.max(5, Math.round((v1 / scalePos) * 100)))
                        : 0;
                const h2Pos =
                    v2 != null && v2 > 0
                        ? Math.min(100, Math.max(5, Math.round((v2 / scalePos) * 100)))
                        : 0;

                const h1Neg =
                    v1 != null && v1 < 0
                        ? Math.min(100, Math.max(5, Math.round((Math.abs(v1) / scaleNeg) * 100)))
                        : 0;
                const h2Neg =
                    v2 != null && v2 < 0
                        ? Math.min(100, Math.max(5, Math.round((Math.abs(v2) / scaleNeg) * 100)))
                        : 0;

                barsHtml = renderHTML`
                    <div class="w-full flex flex-col h-[176px]">
                        <div class="w-full flex items-end justify-center gap-1" style="height: ${posZonePct}%;">
                            <div style="height: ${h1Pos}%;" class="w-3.5 sm:w-4 rounded-t-[6px] transition-all duration-300 group-hover:brightness-95 ${c1} ${h1Pos === 0 ? 'opacity-0' : ''}"></div>
                            <div style="height: ${h2Pos}%;" class="w-3.5 sm:w-4 rounded-t-[6px] transition-all duration-300 group-hover:brightness-95 ${c2} ${h2Pos === 0 ? 'opacity-0' : ''}"></div>
                        </div>
                        <div class="w-full border-t border-[#CBD5E1] relative" title="Mốc 0"></div>
                        <div class="w-full flex items-start justify-center gap-1" style="height: ${negZonePct}%;">
                            <div style="height: ${h1Neg}%;" class="w-3.5 sm:w-4 rounded-b-[6px] transition-all duration-300 group-hover:brightness-95 bg-rose-500 ${h1Neg === 0 ? 'opacity-0' : ''}"></div>
                            <div style="height: ${h2Neg}%;" class="w-3.5 sm:w-4 rounded-b-[6px] transition-all duration-300 group-hover:brightness-95 bg-rose-500 ${h2Neg === 0 ? 'opacity-0' : ''}"></div>
                        </div>
                    </div>
                `;
            } else if (hasNegative && !hasPositive) {
                const h1Neg =
                    v1 != null && v1 < 0
                        ? Math.min(100, Math.max(5, Math.round((Math.abs(v1) / scaleNeg) * 100)))
                        : 0;
                const h2Neg =
                    v2 != null && v2 < 0
                        ? Math.min(100, Math.max(5, Math.round((Math.abs(v2) / scaleNeg) * 100)))
                        : 0;
                barsHtml = renderHTML`
                    <div class="w-full flex flex-col h-[176px]">
                        <div class="w-full border-t border-[#CBD5E1] relative" title="Mốc 0"></div>
                        <div class="w-full flex items-start justify-center gap-1 h-full pt-0.5">
                            <div style="height: ${h1Neg}%;" class="w-3.5 sm:w-4 rounded-b-[6px] transition-all duration-300 group-hover:brightness-95 bg-rose-500 ${h1Neg === 0 ? 'opacity-0' : ''}"></div>
                            <div style="height: ${h2Neg}%;" class="w-3.5 sm:w-4 rounded-b-[6px] transition-all duration-300 group-hover:brightness-95 bg-rose-500 ${h2Neg === 0 ? 'opacity-0' : ''}"></div>
                        </div>
                    </div>
                `;
            } else {
                const h1 =
                    v1 != null && v1 > 0
                        ? Math.min(100, Math.max(5, Math.round((v1 / scalePos) * 100)))
                        : 0;
                const h2 =
                    v2 != null && v2 > 0
                        ? Math.min(100, Math.max(5, Math.round((v2 / scalePos) * 100)))
                        : 0;
                barsHtml = renderHTML`
                    <div class="w-full flex items-end justify-center gap-1 h-[176px]">
                        <div style="height: ${h1}%;" class="w-3.5 sm:w-4.5 rounded-t-[6px] transition-all duration-300 group-hover:brightness-95 ${c1} ${h1 === 0 ? 'opacity-0' : ''}"></div>
                        <div style="height: ${h2}%;" class="w-3.5 sm:w-4.5 rounded-t-[6px] transition-all duration-300 group-hover:brightness-95 ${c2} ${h2 === 0 ? 'opacity-0' : ''}"></div>
                    </div>
                `;
            }

            return renderHTML`
            <div tabindex="0" data-report-point data-point-detail="${it.fullName || it.label} · ${label1}: ${v1Tip} · ${label2}: ${v2Tip}" class="flex-1 flex flex-col items-center justify-end h-full group ${dualColWidthCls} relative cursor-pointer focus:outline-none rounded-[6px]" title="${it.fullName || it.label}\n${label1}: ${v1Tip}\n${label2}: ${v2Tip}">
                <div class="hidden group-hover:block group-focus:block absolute top-1 left-1/2 -translate-x-1/2 bg-[#092C4C] text-white text-[10.5px] leading-snug px-2.5 py-1.5 rounded-[7px] shadow-lg whitespace-nowrap z-30 pointer-events-none">
                    <div class="font-bold mb-0.5">${it.fullName || it.label}</div>
                    <div>${label1}: <strong>${v1Tip}</strong></div>
                    <div>${label2}: <strong>${v2Tip}</strong></div>
                </div>
                ${trustedHTML(barsHtml)}
                <div class="absolute top-full left-0 right-0 text-[10.5px] font-medium text-[#646B72] group-hover:text-[#E04F16] truncate text-center pt-1.5 tabular-nums" title="${it.fullName || it.label}">${it.label}</div>
            </div>
        `;
        })
        .join('');

    container.innerHTML = renderHTML`
        <div class="relative w-full h-full pl-14 pr-2 pt-2 flex flex-col justify-end min-w-[360px]">
            <div class="relative h-[176px] w-full">
                <div class="absolute inset-0 flex flex-col justify-between pointer-events-none">
                    ${trustedHTML(renderReportGridlinesHtml(gridTicks, hasNegative))}
                </div>
                <div class="relative z-10 w-full h-full flex items-end justify-around gap-1.5 px-1">
                    ${trustedHTML(columnsHtml)}
                </div>
            </div>
            <div class="h-6 flex-shrink-0"></div>
        </div>
    `;
    bindReportChartDetails(container);
}

function renderSingleBarChart(containerId, items, barColor) {
    const container = document.getElementById(containerId);
    if (!container) return;
    if (!items || items.length === 0) {
        container.innerHTML = renderHTML`
            <div class="h-full w-full flex flex-col items-center justify-center text-[#646B72] py-6">
                <svg class="w-8 h-8 mb-1.5 text-[#CBD5E1]" fill="none" stroke="currentColor" stroke-width="1.5" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M3 3v18h18M7 16v-4m4 4V8m4 8v-6m4 6v-9"/></svg>
                <span class="text-[12px] font-medium">Chưa có phát sinh số liệu</span>
            </div>
        `;
        bindReportChartDetails(container);
        return;
    }

    const allVals = items.map((it) =>
        it.value != null && !isNaN(it.value) ? Number(it.value) : 0
    );
    const maxPositive = Math.max(0, ...allVals.filter((v) => v > 0));
    const maxNegative = Math.max(0, ...allVals.filter((v) => v < 0).map((v) => Math.abs(v)));
    const hasNegative = maxNegative > 0;
    const hasPositive = maxPositive > 0;

    const scalePos = niceReportChartScale(maxPositive);
    const scaleNeg = niceReportChartScale(maxNegative);
    let posZonePct = 50;
    let negZonePct = 50;
    if (hasPositive && hasNegative) {
        const totalSpan = scalePos + scaleNeg;
        posZonePct = Math.max(25, Math.min(75, Math.round((scalePos / totalSpan) * 100)));
        negZonePct = 100 - posZonePct;
    }

    const gridTicks =
        hasPositive && hasNegative
            ? [scalePos, scalePos / 2, 0, -scaleNeg / 2, -scaleNeg]
            : hasNegative && !hasPositive
              ? [0, -scaleNeg * 0.25, -scaleNeg * 0.5, -scaleNeg * 0.75, -scaleNeg]
              : [scalePos, scalePos * 0.75, scalePos * 0.5, scalePos * 0.25, 0];

    const colBar = barColor || 'bg-[#FE9F43]';
    const singleColWidthCls =
        items.length <= 6 ? 'min-w-[68px] max-w-[144px]' : 'min-w-[48px] max-w-[84px]';

    const columnsHtml = items
        .map((it) => {
            const val = it.value != null && !isNaN(it.value) ? Number(it.value) : 0;
            const valTip = `${formatVND(val)} đ${val < 0 ? ' (Âm)' : ''}`;

            let barHtml = '';
            if (hasPositive && hasNegative) {
                const hPos =
                    val > 0 ? Math.min(100, Math.max(5, Math.round((val / scalePos) * 100))) : 0;
                const hNeg =
                    val < 0
                        ? Math.min(100, Math.max(5, Math.round((Math.abs(val) / scaleNeg) * 100)))
                        : 0;
                barHtml = renderHTML`
                    <div class="w-full flex flex-col h-[176px]">
                        <div class="w-full flex items-end justify-center" style="height: ${posZonePct}%;">
                            <div style="height: ${hPos}%;" class="w-6 sm:w-8 rounded-t-[7px] transition-all duration-300 group-hover:brightness-95 ${colBar} ${hPos === 0 ? 'opacity-0' : ''}"></div>
                        </div>
                        <div class="w-full border-t border-[#CBD5E1] relative" title="Mốc 0"></div>
                        <div class="w-full flex items-start justify-center" style="height: ${negZonePct}%;">
                            <div style="height: ${hNeg}%;" class="w-6 sm:w-8 rounded-b-[7px] transition-all duration-300 group-hover:brightness-95 bg-rose-500 ${hNeg === 0 ? 'opacity-0' : ''}"></div>
                        </div>
                    </div>
                `;
            } else if (hasNegative && !hasPositive) {
                const hNeg =
                    val < 0
                        ? Math.min(100, Math.max(5, Math.round((Math.abs(val) / scaleNeg) * 100)))
                        : 0;
                barHtml = renderHTML`
                    <div class="w-full flex flex-col h-[176px]">
                        <div class="w-full border-t border-[#CBD5E1] relative" title="Mốc 0"></div>
                        <div class="w-full flex items-start justify-center h-full pt-0.5">
                            <div style="height: ${hNeg}%;" class="w-6 sm:w-8 rounded-b-[7px] transition-all duration-300 group-hover:brightness-95 bg-rose-500 ${hNeg === 0 ? 'opacity-0' : ''}"></div>
                        </div>
                    </div>
                `;
            } else {
                const h =
                    val > 0 ? Math.min(100, Math.max(5, Math.round((val / scalePos) * 100))) : 0;
                barHtml = renderHTML`
                    <div class="w-full flex items-end justify-center h-[176px]">
                        <div style="height: ${h}%;" class="w-6 sm:w-8 rounded-t-[7px] transition-all duration-300 group-hover:brightness-95 ${colBar} ${h === 0 ? 'opacity-0' : ''}"></div>
                    </div>
                `;
            }

            return renderHTML`
            <div tabindex="0" data-report-point data-point-detail="${it.fullName || it.label} · ${it.subLabel ? `${it.subLabel} · ` : ''}${valTip}" class="flex-1 flex flex-col items-center justify-end h-full group ${singleColWidthCls} relative cursor-pointer focus:outline-none rounded-[6px]" title="${it.fullName || it.label}\n${it.subLabel || ''}\n${valTip}">
                <div class="hidden group-hover:block group-focus:block absolute top-1 left-1/2 -translate-x-1/2 bg-[#092C4C] text-white text-[10.5px] leading-snug px-2.5 py-1.5 rounded-[7px] shadow-lg whitespace-nowrap z-30 pointer-events-none">
                    <div class="font-bold mb-0.5">${it.fullName || it.label}</div>
                    <div><strong>${valTip}</strong></div>
                </div>
                ${trustedHTML(barHtml)}
                <div class="absolute top-full left-0 right-0 text-[10.5px] font-medium text-[#646B72] group-hover:text-[#E04F16] truncate text-center pt-1.5 tabular-nums" title="${it.fullName || it.label}">${it.label}</div>
            </div>
        `;
        })
        .join('');

    container.innerHTML = renderHTML`
        <div class="relative w-full h-full pl-14 pr-2 pt-2 flex flex-col justify-end min-w-[360px]">
            <div class="relative h-[176px] w-full">
                <div class="absolute inset-0 flex flex-col justify-between pointer-events-none">
                    ${trustedHTML(renderReportGridlinesHtml(gridTicks, hasNegative))}
                </div>
                <div class="relative z-10 w-full h-full flex items-end justify-around gap-1.5 px-1">
                    ${trustedHTML(columnsHtml)}
                </div>
            </div>
            <div class="h-6 flex-shrink-0"></div>
        </div>
    `;
    bindReportChartDetails(container);
}

function renderBreakdownBars(containerId, items) {
    const container = document.getElementById(containerId);
    if (!container) return;
    if (!items || items.length === 0) {
        container.innerHTML = renderHTML`
            <div class="h-full w-full flex flex-col items-center justify-center text-gray-400 py-4">
                <svg class="w-7 h-7 text-gray-400 mb-1" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.75" d="M11 3.055A9.001 9.001 0 1020.945 13H11V3.055z"/><path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.75" d="M20.488 9H15V3.512A9.025 9.025 0 0120.488 9z"/></svg>
                <span class="text-[11.5px] font-medium">Chưa có dữ liệu cơ cấu</span>
            </div>
        `;
        return;
    }

    const absTotal = items.reduce((a, b) => a + Math.abs(Number(b.value) || 0), 0);

    container.innerHTML = items
        .map((it) => {
            const val = Number(it.value) || 0;
            const rawPct = absTotal > 0 ? Math.round((val / absTotal) * 100) : 0;
            const pct = Math.max(-100, Math.min(100, rawPct));
            const barWidth = Math.max(0, Math.min(100, Math.abs(pct)));
            const unitSuffix = it.unit !== undefined ? it.unit : 'đ';
            return renderHTML`
            <div class="space-y-1">
                <div class="flex items-center justify-between text-[11.5px]">
                    <span class="font-medium text-gray-700 truncate pr-2 flex items-center space-x-1.5">
                        <span class="w-2 h-2 rounded-full ${it.dotClass || 'bg-blue-500'}"></span>
                        <span class="truncate">${it.label}</span>
                    </span>
                    <span class="font-bold text-gray-900 tabular-nums flex-shrink-0">${formatVND(val)}${unitSuffix ? ` ${unitSuffix}` : ''} <span class="text-gray-400 font-normal">(${pct}%)</span></span>
                </div>
                <div class="h-2 w-full bg-gray-100 rounded-full overflow-hidden">
                    <div style="width: ${barWidth}%;" class="h-full rounded-full transition-all duration-500 ${it.barClass || 'bg-[#FE9F43]'}"></div>
                </div>
            </div>
        `;
        })
        .join('');
}

function filterReportTable() {
    const query = (document.getElementById('rep-table-search')?.value || '').toLowerCase().trim();
    const tbody = document.getElementById('rep-table-tbody');
    if (!tbody) return;
    const rows = Array.from(tbody.querySelectorAll('tr'));
    let visibleCount = 0;
    rows.forEach((r) => {
        const text = r.textContent.toLowerCase();
        if (!query || text.includes(query)) {
            r.style.display = '';
            visibleCount++;
        } else {
            r.style.display = 'none';
        }
    });
    const badge = document.getElementById('rep-table-badge');
    if (badge) {
        badge.textContent = `${visibleCount}/${rows.length} dòng`;
    }
}

function exportCurrentReport() {
    const thead = document.getElementById('rep-table-thead');
    const tbody = document.getElementById('rep-table-tbody');
    if (!thead || !tbody) return;

    const headers = Array.from(thead.querySelectorAll('th')).map(
        (th) => `"${(th.innerText || th.textContent || '').replace(/"/g, '""').trim()}"`
    );
    const rows = Array.from(tbody.querySelectorAll('tr')).filter((r) => r.style.display !== 'none');

    if (rows.length === 0) {
        showToast('Không có dữ liệu nào để xuất!', 'warning');
        return;
    }

    const csvRows = [headers.join(',')];
    rows.forEach((r) => {
        const cols = Array.from(r.querySelectorAll('td')).map((td) => {
            let txt = (td.innerText || td.textContent || '')
                .replace(/"/g, '""')
                .replace(/\n/g, ' ')
                .trim();
            if (/^[=+\-@\t\r]/.test(txt)) {
                txt = "'" + txt;
            }
            return `"${txt}"`;
        });
        csvRows.push(cols.join(','));
    });

    const csvContent = '\uFEFF' + csvRows.join('\r\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    const dateFilter = document.getElementById('rep-date-filter')?.value || 'this_month';
    const customFrom = document.getElementById('rep-date-from')?.value;
    const customTo = document.getElementById('rep-date-to')?.value;
    const dateSuffix =
        dateFilter === 'custom' && customFrom && customTo
            ? `${customFrom}_den_${customTo}`
            : dateFilter;
    link.setAttribute('download', `BaoCao_${currentReportTab}_${dateSuffix}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);

    showToast('Đã xuất báo cáo dạng CSV.', 'success');
}

function printCurrentReport() {
    printRegion('view-reports', false);
}

function onReportDateFilterChange() {
    const filter = document.getElementById('rep-date-filter')?.value;
    const customContainer = document.getElementById('rep-custom-date-container');
    const fromInput = document.getElementById('rep-date-from');
    const toInput = document.getElementById('rep-date-to');

    if (filter === 'custom') {
        if (customContainer) {
            customContainer.classList.remove('hidden');
            customContainer.classList.add('inline-flex');
        }
        const now = new Date();
        const y = now.getFullYear();
        const m = String(now.getMonth() + 1).padStart(2, '0');
        const d = String(now.getDate()).padStart(2, '0');
        if (fromInput && !fromInput.value) {
            fromInput.value = `${y}-${m}-01`;
        }
        if (toInput && !toInput.value) {
            toInput.value = `${y}-${m}-${d}`;
        }
    } else {
        if (customContainer) {
            customContainer.classList.add('hidden');
            customContainer.classList.remove('inline-flex');
        }
    }
    renderReports();
}

// --- Báo cáo Lãi lỗ (lợi nhuận ròng tạm tính) ---
// Các khoản chi trong Sổ quỹ thuộc danh sách này được tính là CHI PHÍ HOẠT ĐỘNG
// và bị trừ khỏi lợi nhuận. Các khoản khác (nhập hàng, trả nợ NCC) không phải chi phí
// của kỳ nên không đưa vào lãi lỗ để tránh tính trùng.
const OPERATING_EXPENSE_CATEGORIES = [
    'Chi phí mặt bằng',
    'Chi phí lương nhân viên',
    'Chi phí vận chuyển',
    'Chi phí điện nước & mạng',
    'Chi khác'
];
// Các phiếu chi KHÔNG phải chi phí hoạt động: nhập hàng (ghi vào kho, giá vốn tính khi bán),
// trả nợ NCC (không tạo lợi nhuận) và các khoản hoàn tiền khách (đã phản ánh ở doanh thu thuần).
const NON_OPERATING_CHI_CATEGORIES = new Set([
    'Nhập hàng',
    'Chi trả nợ NCC',
    'Trả hàng bán',
    'Hủy hóa đơn',
    'Hoàn phí giao hàng',
    'Chi bù đổi hàng NCC',
    'Hoàn tiền đổi hàng'
]);

function isOperatingExpenseChi(entry) {
    if (!entry || entry.type !== 'chi') return false;
    const cat = entry.category || 'Chưa phân loại';
    if (OPERATING_EXPENSE_CATEGORIES.includes(cat)) return true;
    return !NON_OPERATING_CHI_CATEGORIES.has(cat);
}

// Tính doanh thu, giá vốn và lợi nhuận gộp cho một kỳ — tách riêng để tab Bán hàng
// và tab Lãi lỗ dùng chung cùng một cách tính.
function computeSalesFigures(data, currentBranch, dateFilter, customFrom, customTo) {
    const isAll =
        currentBranch ===
        (typeof ALL_BRANCHES !== 'undefined' ? ALL_BRANCHES : 'Toàn bộ chi nhánh');
    const branchInvoices = (data.invoices || []).filter(
        (i) =>
            (isAll || (i.branch || FALLBACK_BRANCH) === currentBranch) &&
            (i.status !== 'cancelled' || i.bookingVersion === 2)
    );
    const validInvoices = branchInvoices.filter((i) =>
        matchesDateFilter(i.time, dateFilter, customFrom, customTo)
    );
    const legacyCancelled = new Set(
        (data.invoices || [])
            .filter((i) => i.status === 'cancelled' && i.bookingVersion !== 2)
            .map((i) => i.code)
    );
    const branchReturns = (data.returns || []).filter(
        (r) =>
            (isAll || (r.branch || FALLBACK_BRANCH) === currentBranch) &&
            !legacyCancelled.has(r.invoiceCode)
    );
    const validReturns = branchReturns.filter((r) =>
        matchesDateFilter(r.time, dateFilter, customFrom, customTo)
    );

    const grossRevenue = validInvoices.reduce((a, c) => a + (c.total || 0), 0);
    const totalReturns = validReturns.reduce(
        (a, c) => a + (c.returnValue ?? c.totalRefund ?? 0),
        0
    );
    const netRevenue = grossRevenue - totalReturns;

    let totalCost = 0;
    validInvoices.forEach((inv) =>
        (inv.items || []).forEach((item) => {
            totalCost += (item.costPrice ?? 0) * item.qty;
        })
    );
    validReturns.forEach((ret) =>
        (ret.items || []).forEach((item) => {
            totalCost -= (item.costPrice ?? 0) * item.qty;
        })
    );
    const unknownCost =
        validInvoices.some((inv) => inv.items.some((item) => item.costPrice == null)) ||
        validReturns.some((ret) => ret.items.some((item) => item.costPrice == null));
    const grossProfit = netRevenue - totalCost;
    const margin = netRevenue > 0 ? ((grossProfit / netRevenue) * 100).toFixed(1) : '0.0';

    return {
        isAll,
        validInvoices,
        validReturns,
        grossRevenue,
        totalReturns,
        netRevenue,
        totalCost,
        grossProfit,
        margin,
        invoicesCount: validInvoices.length,
        returnsCount: validReturns.length,
        unknownCost
    };
}

function computeOperatingExpenses(data, currentBranch, dateFilter, customFrom, customTo) {
    const isAll =
        currentBranch ===
        (typeof ALL_BRANCHES !== 'undefined' ? ALL_BRANCHES : 'Toàn bộ chi nhánh');
    const validCashbook = (data.cashbook || []).filter(
        (c) =>
            (isAll || (c.branch || FALLBACK_BRANCH) === currentBranch) &&
            matchesDateFilter(c.time, dateFilter, customFrom, customTo)
    );

    const byCategory = Object.create(null);
    let unclassified = 0;
    let count = 0;
    validCashbook.forEach((c) => {
        if (c.type !== 'chi') return;
        const amt = Number(c.amount) || 0;
        if (amt <= 0) return;
        const cat = c.category || 'Chưa phân loại';
        if (OPERATING_EXPENSE_CATEGORIES.includes(cat)) {
            byCategory[cat] = (byCategory[cat] || 0) + amt;
            count += 1;
        } else if (!NON_OPERATING_CHI_CATEGORIES.has(cat)) {
            unclassified += amt;
            count += 1;
        }
    });
    const classified = OPERATING_EXPENSE_CATEGORIES.reduce(
        (sum, cat) => sum + (byCategory[cat] || 0),
        0
    );
    return {
        byCategory,
        classified,
        unclassified,
        total: classified + unclassified,
        count,
        validCashbook
    };
}

function renderReports() {
    const data = KVStore.data;
    const currentBranch = getCurrentBranch();
    const isAll =
        currentBranch ===
        (typeof ALL_BRANCHES !== 'undefined' ? ALL_BRANCHES : 'Toàn bộ chi nhánh');
    let branchProducts;
    if (isAll) {
        const prodMap = new Map();
        (data.products || []).forEach((p) => {
            const code = p.code;
            if (!prodMap.has(code)) {
                prodMap.set(code, {
                    ...p,
                    stock: 0,
                    costValue: 0,
                    retailValue: 0,
                    minStock: 0,
                    imeis: [],
                    branchStocks: []
                });
            }
            const item = prodMap.get(code);
            const bName = p.branch || FALLBACK_BRANCH;
            const bStock = Number(p.stock) || 0;
            item.stock += bStock;
            item.costValue += bStock * (Number(p.costPrice) || 0);
            item.retailValue += p.hasImei
                ? (p.imeis || []).reduce(
                      (sum, serial) =>
                          sum + (Number(p.imeiDetails?.[serial]?.salePrice ?? p.price) || 0),
                      0
                  )
                : bStock * (Number(p.price) || 0);
            item.minStock = Math.max(item.minStock, Number(p.minStock) || 0);
            if (Array.isArray(p.imeis)) {
                item.imeis.push(...p.imeis);
            }
            item.branchStocks.push({ branch: bName, stock: bStock });
            if (p.status === 'active') item.status = 'active';
            if (!item.price && p.price) item.price = p.price;
            if (!item.costPrice && p.costPrice) item.costPrice = p.costPrice;
        });
        branchProducts = Array.from(prodMap.values()).map((item) => {
            if (item.stock > 0) {
                item.costPrice = item.costValue / item.stock;
                item.price = item.retailValue / item.stock;
            }
            item.branchBreakdown = item.branchStocks
                .map((b) => `${b.branch}: ${b.stock}`)
                .join(' · ');
            return item;
        });
    } else {
        branchProducts = (data.products || []).filter(
            (p) => (p.branch || FALLBACK_BRANCH) === currentBranch
        );
    }

    const repBranchEl = document.getElementById('rep-branch-name');
    if (repBranchEl) repBranchEl.textContent = isAll ? 'Toàn bộ chi nhánh' : currentBranch;

    const dateFilter = document.getElementById('rep-date-filter')?.value || 'this_month';
    const customFrom = document.getElementById('rep-date-from')?.value;
    const customTo = document.getElementById('rep-date-to')?.value;

    const repDateSummary = document.getElementById('rep-date-summary');
    if (repDateSummary) {
        if (dateFilter === 'custom') {
            const fText = customFrom ? customFrom.split('-').reverse().join('/') : '...';
            const tText = customTo ? customTo.split('-').reverse().join('/') : '...';
            repDateSummary.textContent = `| ${fText} - ${tText}`;
        } else {
            const filterLabels = {
                today: 'Hôm nay',
                yesterday: 'Hôm qua',
                '7days': '7 ngày qua',
                '30days': '30 ngày qua',
                this_month: 'Tháng này',
                last_month: 'Tháng trước',
                this_quarter: 'Quý này',
                this_year: 'Năm nay',
                all: 'Tất cả thời gian'
            };
            repDateSummary.textContent = `| ${filterLabels[dateFilter] || dateFilter}`;
        }
    }

    if (currentReportTab === 'sales') {
        renderSalesReportTab(data, currentBranch, branchProducts, dateFilter, customFrom, customTo);
    } else if (currentReportTab === 'pnl') {
        renderPnlReportTab(data, currentBranch, branchProducts, dateFilter, customFrom, customTo);
    } else if (currentReportTab === 'products') {
        renderProductsReportTab(
            data,
            currentBranch,
            branchProducts,
            dateFilter,
            customFrom,
            customTo
        );
    } else if (currentReportTab === 'cashflow') {
        renderCashflowReportTab(
            data,
            currentBranch,
            branchProducts,
            dateFilter,
            customFrom,
            customTo
        );
    } else if (currentReportTab === 'inventory') {
        renderInventoryReportTab(
            data,
            currentBranch,
            branchProducts,
            dateFilter,
            customFrom,
            customTo
        );
    }

    filterReportTable();
}

function renderSalesReportTab(
    data,
    currentBranch,
    branchProducts,
    dateFilter,
    customFrom,
    customTo
) {
    const {
        isAll,
        validInvoices,
        validReturns,
        grossRevenue,
        totalReturns,
        netRevenue,
        totalCost,
        grossProfit,
        margin,
        invoicesCount,
        returnsCount,
        unknownCost
    } = computeSalesFigures(data, currentBranch, dateFilter, customFrom, customTo);
    const aov = invoicesCount > 0 ? Math.round(grossRevenue / invoicesCount) : 0;

    // 1. KPI Cards
    updateKpiCard(
        1,
        '₫',
        'Doanh thu thuần',
        `${formatVND(netRevenue)} đ`,
        renderHTML`<span class="text-emerald-600 font-semibold">Đã trừ trả hàng (${formatVND(totalReturns)} đ)</span>`,
        'bg-blue-500/15 text-[#E04F16]'
    );
    updateKpiCard(
        2,
        '',
        'Lợi nhuận gộp',
        unknownCost ? 'Thiếu giá vốn lịch sử' : `${formatVND(grossProfit)} đ`,
        renderHTML`Tỷ suất: <span id="rep-margin" class="font-bold text-[#E04F16]">${unknownCost ? '—' : margin + '%'}</span>`,
        'bg-emerald-500/15 text-emerald-600'
    );
    updateKpiCard(
        3,
        '',
        'Số lượng hóa đơn',
        `${invoicesCount} đơn`,
        renderHTML`TB đơn (AOV): <span id="rep-kpi-aov-sub" class="font-bold text-gray-700">${formatVND(aov)} đ</span>`,
        'bg-[#FFF6EE] text-[#E04F16]'
    );
    updateKpiCard(
        4,
        '',
        'Tổng giá trị trả hàng',
        `${formatVND(totalReturns)} đ`,
        renderHTML`<span class="font-semibold text-gray-800">${returnsCount}</span> phiếu trả hàng`,
        'bg-rose-500/15 text-rose-600'
    );

    // 2. Chart Titles & Legends
    const mainTitleEl = document.getElementById('rep-main-chart-title');
    if (mainTitleEl) mainTitleEl.textContent = 'Xu hướng Doanh thu & Lợi nhuận';
    const mainLegendEl = document.getElementById('rep-main-chart-legend');
    if (mainLegendEl) {
        mainLegendEl.innerHTML = renderHTML`
            <span class="inline-flex items-center space-x-1.5"><span class="w-2.5 h-2.5 rounded-sm bg-[#FE9F43]"></span><span>Doanh thu</span></span>
            <span class="inline-flex items-center space-x-1.5"><span class="w-2.5 h-2.5 rounded-sm bg-emerald-500"></span><span>Lợi nhuận</span></span>
        `;
    }

    const sideTitleEl = document.getElementById('rep-side-chart-title');
    if (sideTitleEl) sideTitleEl.textContent = 'Phương thức thanh toán';
    const sideBadgeEl = document.getElementById('rep-side-chart-badge');
    if (sideBadgeEl) sideBadgeEl.textContent = 'Tỷ trọng';

    // 3. Main Chart Data (Group by date)
    const dayMap = Object.create(null);
    validInvoices.forEach((inv) => {
        const d = parseRecordDate(inv.time);
        const dayKey = d
            ? `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`
            : 'Khác';
        if (!dayMap[dayKey]) {
            dayMap[dayKey] = {
                dayKey,
                dateObj: d || new Date(0),
                gross: 0,
                cost: 0,
                returns: 0,
                count: 0,
                unknownCost: false
            };
        }
        dayMap[dayKey].gross += inv.total || 0;
        dayMap[dayKey].count += 1;
        (inv.items || []).forEach((item) => {
            dayMap[dayKey].cost += (item.costPrice ?? 0) * item.qty;
            dayMap[dayKey].unknownCost ||= item.costPrice == null;
        });
    });

    validReturns.forEach((ret) => {
        const d = parseRecordDate(ret.time);
        const dayKey = d
            ? `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`
            : 'Khác';
        if (!dayMap[dayKey]) {
            dayMap[dayKey] = {
                dayKey,
                dateObj: d || new Date(0),
                gross: 0,
                cost: 0,
                returns: 0,
                count: 0,
                unknownCost: false
            };
        }
        dayMap[dayKey].returns += ret.returnValue ?? ret.totalRefund ?? 0;
        (ret.items || []).forEach((item) => {
            dayMap[dayKey].cost -= (item.costPrice ?? 0) * item.qty;
            dayMap[dayKey].unknownCost ||= item.costPrice == null;
        });
    });

    const daysSorted = Object.values(dayMap).sort((a, b) => a.dateObj - b.dateObj);
    const chartItems = daysSorted.map((d) => {
        const net = d.gross - d.returns;
        const profit = net - d.cost;
        return {
            label: d.dayKey.slice(0, 5),
            fullName: d.dayKey,
            val1: net,
            val2: d.unknownCost ? null : profit
        };
    });
    renderDualBarChart(
        'rep-main-chart-container',
        chartItems,
        'Doanh thu thuần',
        'bg-[#FE9F43]',
        'Lợi nhuận',
        'bg-emerald-500'
    );

    // 4. Side Chart: Payment breakdown
    const methods = { cash: 0, transfer: 0, card: 0, unknown: 0 };
    let debtTotal = 0;
    let codTotal = 0;
    validInvoices.forEach((inv) => {
        const due = Math.max(0, inv.total - (inv.returnedTotal || 0) - inv.paid);
        if (inv.cod) codTotal += due;
        else debtTotal += due;
        const payments =
            inv.payments && inv.payments.length > 0
                ? inv.payments
                : [{ amount: inv.paid, method: inv.paymentMethod || 'unknown' }];
        payments.forEach((p) => {
            const key = normalizePaymentMethod(p.method);
            methods[key] = (methods[key] || 0) + (Number(p.amount) || 0);
        });
    });
    const revBreakdown = [
        {
            label: 'Chuyển khoản (VietQR)',
            value: methods.transfer,
            dotClass: 'bg-[#FE9F43]',
            barClass: 'bg-[#FE9F43]'
        },
        {
            label: 'Tiền mặt',
            value: methods.cash,
            dotClass: 'bg-emerald-500',
            barClass: 'bg-emerald-500'
        },
        {
            label: 'Thẻ / POS',
            value: methods.card,
            dotClass: 'bg-indigo-600',
            barClass: 'bg-indigo-600'
        }
    ];
    if (codTotal > 0)
        revBreakdown.push({
            label: 'COD chưa thu (tiền hàng)',
            value: codTotal,
            dotClass: 'bg-amber-500',
            barClass: 'bg-amber-500'
        });
    if (methods.unknown > 0) {
        revBreakdown.push({
            label: 'Phương thức khác / Chưa xác định',
            value: methods.unknown,
            dotClass: 'bg-gray-400',
            barClass: 'bg-gray-400'
        });
    }
    revBreakdown.push({
        label: 'Khách nợ / Chưa trả',
        value: debtTotal,
        dotClass: 'bg-amber-500',
        barClass: 'bg-amber-500'
    });
    renderBreakdownBars('rep-breakdown-container', revBreakdown);

    // 5. Table Rendering
    const tableTitleEl = document.getElementById('rep-table-title');
    if (tableTitleEl) tableTitleEl.textContent = 'Chi tiết Doanh thu theo từng ngày';

    const thead = document.getElementById('rep-table-thead');
    if (thead) {
        thead.innerHTML = renderHTML`
            <tr class="bg-gray-100/80 text-gray-700 font-bold border-b border-gray-200">
                <th class="py-2.5 px-3">Ngày ghi nhận</th>
                <th class="py-2.5 px-3 text-center">Số hóa đơn</th>
                <th class="py-2.5 px-3 text-right">Doanh thu bán</th>
                <th class="py-2.5 px-3 text-right">Tiền trả lại</th>
                <th class="py-2.5 px-3 text-right">Doanh thu thuần</th>
                <th class="py-2.5 px-3 text-right">Tiền vốn</th>
                <th class="py-2.5 px-3 text-right">Lợi nhuận gộp</th>
                <th class="py-2.5 px-3 text-right">Tỷ suất LN</th>
            </tr>
        `;
    }

    const daysDesc = [...daysSorted].reverse();
    const tbody = document.getElementById('rep-table-tbody');
    if (tbody) {
        tbody.innerHTML = daysDesc
            .map((d) => {
                const net = d.gross - d.returns;
                const profit = net - d.cost;
                const rate = net > 0 ? ((profit / net) * 100).toFixed(1) : '0.0';
                return renderHTML`
                <tr class="hover:bg-blue-50/40 transition-colors">
                    <td class="py-2.5 px-3 font-semibold text-gray-900 font-mono">${d.dayKey}</td>
                    <td class="py-2.5 px-3 text-center font-bold text-gray-700">${d.count}</td>
                    <td class="py-2.5 px-3 text-right font-medium text-gray-800 tabular-nums">${formatVND(d.gross)} đ</td>
                    <td class="py-2.5 px-3 text-right font-medium text-rose-600 tabular-nums">${d.returns > 0 ? '-' + formatVND(d.returns) + ' đ' : '0 đ'}</td>
                    <td class="py-2.5 px-3 text-right font-bold text-[#E04F16] tabular-nums">${formatVND(net)} đ</td>
                    <td class="py-2.5 px-3 text-right font-medium text-gray-600 tabular-nums">${d.unknownCost ? 'Thiếu giá vốn' : formatVND(d.cost) + ' đ'}</td>
                    <td class="py-2.5 px-3 text-right font-bold text-emerald-600 tabular-nums">${d.unknownCost ? 'Chưa xác định' : formatVND(profit) + ' đ'}</td>
                    <td class="py-2.5 px-3 text-right font-bold tabular-nums ${parseFloat(rate) >= 20 ? 'text-emerald-600' : 'text-amber-600'}">${d.unknownCost ? '—' : rate + '%'}</td>
                </tr>
            `;
            })
            .join('');
    }

    const tableBadgeEl = document.getElementById('rep-table-badge');
    if (tableBadgeEl) tableBadgeEl.textContent = `${daysDesc.length} ngày`;

    const footer = document.getElementById('rep-table-footer');
    if (footer) {
        footer.innerHTML = renderHTML`
            <div class="flex items-center space-x-4">
                <span>Tổng cộng: <strong class="text-gray-900">${invoicesCount}</strong> đơn hàng</span>
                <span>Doanh thu bán: <strong class="text-gray-900">${formatVND(grossRevenue)} đ</strong></span>
            </div>
            <div class="flex items-center space-x-4">
                <span>DT thuần: <strong class="text-[#E04F16]">${formatVND(netRevenue)} đ</strong></span>
                <span>Lợi nhuận gộp: <strong class="text-emerald-600">${unknownCost ? 'Thiếu giá vốn lịch sử' : formatVND(grossProfit) + ' đ'}</strong></span>
                <span>Tỷ suất TB: <strong class="text-gray-900">${unknownCost ? '—' : margin + '%'}</strong></span>
            </div>
        `;
    }
}

function renderProductsReportTab(
    data,
    currentBranch,
    branchProducts,
    dateFilter,
    customFrom,
    customTo
) {
    const isAll =
        currentBranch ===
        (typeof ALL_BRANCHES !== 'undefined' ? ALL_BRANCHES : 'Toàn bộ chi nhánh');
    const branchInvoices = (data.invoices || []).filter(
        (i) =>
            (isAll || (i.branch || FALLBACK_BRANCH) === currentBranch) &&
            (i.status !== 'cancelled' || i.bookingVersion === 2)
    );
    const validInvoices = branchInvoices.filter((i) =>
        matchesDateFilter(i.time, dateFilter, customFrom, customTo)
    );

    const productsByCode = new Map();
    for (const p of branchProducts) if (!productsByCode.has(p.code)) productsByCode.set(p.code, p);
    const legacyCancelled = new Set(
        (data.invoices || [])
            .filter((i) => i.status === 'cancelled' && i.bookingVersion !== 2)
            .map((i) => i.code)
    );
    const prodMap = Object.create(null);
    validInvoices.forEach((inv) => {
        (inv.items || []).forEach((it) => {
            if (!prodMap[it.code]) {
                const p = productsByCode.get(it.code);
                prodMap[it.code] = {
                    code: it.code,
                    name: it.name,
                    category: p?.category || 'Chung',
                    costPrice: it.costPrice ?? 0,
                    totalCost: 0,
                    unknownCost: false,
                    stock: p ? p.stock || 0 : 0,
                    minStock: p ? p.minStock || 0 : 0,
                    qty: 0,
                    revenue: 0
                };
            }
            prodMap[it.code].qty += it.qty || 1;
            prodMap[it.code].revenue += invoiceLineNet(inv, it);
            prodMap[it.code].totalCost += (it.costPrice ?? 0) * it.qty;
            prodMap[it.code].unknownCost ||= it.costPrice == null;
        });
    });

    (data.returns || [])
        .filter(
            (r) =>
                (isAll || (r.branch || FALLBACK_BRANCH) === currentBranch) &&
                matchesDateFilter(r.time, dateFilter, customFrom, customTo) &&
                !legacyCancelled.has(r.invoiceCode)
        )
        .forEach((r) =>
            (r.items || []).forEach((it) => {
                if (!prodMap[it.code]) {
                    const existing = productsByCode.get(it.code);
                    prodMap[it.code] = {
                        code: it.code,
                        name: it.name || existing?.name || it.code,
                        category: existing?.category || 'Chung',
                        stock: existing ? existing.stock || 0 : 0,
                        minStock: existing ? existing.minStock || 0 : 0,
                        qty: 0,
                        revenue: 0,
                        totalCost: 0,
                        unknownCost: false
                    };
                }
                const p = prodMap[it.code];
                p.qty -= it.qty;
                p.revenue -= it.total ?? it.qty * it.price;
                p.totalCost -= (it.costPrice ?? 0) * it.qty;
                p.unknownCost ||= it.costPrice == null;
            })
        );
    const prodList = Object.values(prodMap)
        .map((p) => {
            const totalCost = p.totalCost;
            const profit = p.revenue - totalCost;
            const margin = p.revenue > 0 ? ((profit / p.revenue) * 100).toFixed(1) : '0.0';
            return { ...p, totalCost, profit, margin };
        })
        .sort((a, b) => b.revenue - a.revenue);

    const totalQtySold = prodList.reduce((a, b) => a + b.qty, 0);
    const totalProdRev = prodList.reduce((a, b) => a + b.revenue, 0);
    const totalProdProfit = prodList.reduce((a, b) => a + b.profit, 0);
    const avgPrice = totalQtySold > 0 ? Math.round(totalProdRev / totalQtySold) : 0;
    const avgMargin =
        totalProdRev > 0 ? ((totalProdProfit / totalProdRev) * 100).toFixed(1) : '0.0';
    const topProd = prodList[0];

    // 1. KPI Cards
    updateKpiCard(
        1,
        '',
        'Tổng sản phẩm đã bán',
        `${totalQtySold} SP`,
        renderHTML`Từ <span class="font-semibold text-gray-800">${validInvoices.length}</span> hóa đơn bán`,
        'bg-blue-500/15 text-[#E04F16]'
    );
    updateKpiCard(
        2,
        '₫',
        'Doanh thu sản phẩm',
        `${formatVND(totalProdRev)} đ`,
        renderHTML`Đơn giá TB: <span class="font-semibold text-gray-800">${formatVND(avgPrice)} đ/SP</span>`,
        'bg-emerald-500/15 text-emerald-600'
    );
    updateKpiCard(
        3,
        '',
        'Lợi nhuận hàng hóa',
        prodList.some((p) => p.unknownCost)
            ? 'Thiếu giá vốn lịch sử'
            : `${formatVND(totalProdProfit)} đ`,
        renderHTML`Tỷ suất TB: <span id="rep-margin" class="font-bold text-[#E04F16]">${prodList.some((p) => p.unknownCost) ? '—' : avgMargin + '%'}</span>`,
        'bg-[#FFF6EE] text-[#E04F16]'
    );
    updateKpiCard(
        4,
        '',
        'Mặt hàng dẫn đầu',
        topProd
            ? topProd.name.length > 20
                ? topProd.name.slice(0, 18) + '...'
                : topProd.name
            : 'Chưa có',
        topProd
            ? renderHTML`<span class="font-semibold text-[#E04F16]">${topProd.qty} SP</span> (${formatVND(topProd.revenue)} đ)`
            : 'Chưa phát sinh',
        'bg-amber-500/15 text-amber-600'
    );

    // 2. Chart Titles & Legends
    const mainTitleEl = document.getElementById('rep-main-chart-title');
    if (mainTitleEl) mainTitleEl.textContent = 'Top 5 sản phẩm doanh thu & lợi nhuận cao nhất';
    const mainLegendEl = document.getElementById('rep-main-chart-legend');
    if (mainLegendEl) {
        mainLegendEl.innerHTML = renderHTML`
            <span class="inline-flex items-center space-x-1.5"><span class="w-2.5 h-2.5 rounded-sm bg-[#FE9F43]"></span><span>Doanh thu</span></span>
            <span class="inline-flex items-center space-x-1.5"><span class="w-2.5 h-2.5 rounded-sm bg-emerald-500"></span><span>Lợi nhuận</span></span>
        `;
    }

    const sideTitleEl = document.getElementById('rep-side-chart-title');
    if (sideTitleEl) sideTitleEl.textContent = 'Doanh thu theo Nhóm hàng';
    const sideBadgeEl = document.getElementById('rep-side-chart-badge');
    if (sideBadgeEl) sideBadgeEl.textContent = 'Danh mục';

    // 3. Main Chart: Top 5 products
    const top5 = prodList.slice(0, 5).map((p) => ({
        label: p.code,
        fullName: p.name,
        val1: p.revenue,
        val2: p.unknownCost ? null : p.profit
    }));
    renderDualBarChart(
        'rep-main-chart-container',
        top5,
        'Doanh thu',
        'bg-[#FE9F43]',
        'Lợi nhuận',
        'bg-emerald-500'
    );

    // 4. Side Chart: Category Breakdown
    const catMap = Object.create(null);
    prodList.forEach((p) => {
        catMap[p.category] = (catMap[p.category] || 0) + p.revenue;
    });
    const catItems = Object.entries(catMap).map(([name, val], idx) => {
        const colors = [
            { dot: 'bg-blue-500', bar: 'bg-blue-500' },
            { dot: 'bg-emerald-500', bar: 'bg-emerald-500' },
            { dot: 'bg-[#FE9F43]', bar: 'bg-[#FE9F43]' },
            { dot: 'bg-amber-500', bar: 'bg-amber-500' },
            { dot: 'bg-slate-700', bar: 'bg-slate-700' }
        ];
        const c = colors[idx % colors.length];
        return { label: name, value: val, dotClass: c.dot, barClass: c.bar };
    });
    renderBreakdownBars('rep-breakdown-container', catItems);

    // 5. Table Rendering
    const tableTitleEl = document.getElementById('rep-table-title');
    if (tableTitleEl) tableTitleEl.textContent = 'Bảng xếp hạng hiệu quả kinh doanh theo mặt hàng';

    const thead = document.getElementById('rep-table-thead');
    if (thead) {
        thead.innerHTML = renderHTML`
            <tr class="bg-gray-100/80 text-gray-700 font-bold border-b border-gray-200">
                <th class="py-2.5 px-3">Mã SKU</th>
                <th class="py-2.5 px-3">Tên sản phẩm</th>
                <th class="py-2.5 px-3">Nhóm hàng</th>
                <th class="py-2.5 px-3 text-center">SL bán</th>
                <th class="py-2.5 px-3 text-right">Doanh thu</th>
                <th class="py-2.5 px-3 text-right">Tiền vốn</th>
                <th class="py-2.5 px-3 text-right">Lợi nhuận</th>
                <th class="py-2.5 px-3 text-right">Tỷ suất</th>
                <th class="py-2.5 px-3 text-center">Tồn kho</th>
            </tr>
        `;
    }

    const tbody = document.getElementById('rep-table-tbody');
    if (tbody) {
        tbody.innerHTML = prodList
            .map((p) => {
                const stockBadge =
                    p.stock <= 0
                        ? trustedHTML('<span class="kv-badge kv-badge-danger">Hết hàng (0)</span>')
                        : p.stock <= p.minStock
                          ? renderHTML`<span class="kv-badge kv-badge-warning">Sắp hết (${p.stock})</span>`
                          : renderHTML`<span class="kv-badge kv-badge-success">${p.stock}</span>`;

                return renderHTML`
                <tr class="hover:bg-blue-50/40 transition-colors">
                    <td class="py-2.5 px-3 font-semibold text-[#E04F16] font-mono text-[12px]">${p.code}</td>
                    <td class="py-2.5 px-3 font-semibold text-gray-900 max-w-[260px] truncate" title="${p.name}">${p.name}</td>
                    <td class="py-2.5 px-3 text-gray-600 text-[12px]">${p.category}</td>
                    <td class="py-2.5 px-3 text-center font-bold text-gray-800">${p.qty}</td>
                    <td class="py-2.5 px-3 text-right font-bold text-[#E04F16] tabular-nums">${formatVND(p.revenue)} đ</td>
                    <td class="py-2.5 px-3 text-right font-medium text-gray-600 tabular-nums">${p.unknownCost ? 'Thiếu giá vốn' : formatVND(p.totalCost) + ' đ'}</td>
                    <td class="py-2.5 px-3 text-right font-bold text-emerald-600 tabular-nums">${p.unknownCost ? 'Chưa xác định' : formatVND(p.profit) + ' đ'}</td>
                    <td class="py-2.5 px-3 text-right font-bold tabular-nums ${parseFloat(p.margin) >= 20 ? 'text-emerald-600' : 'text-amber-600'}">${p.unknownCost ? '—' : p.margin + '%'}</td>
                    <td class="py-2.5 px-3 text-center">${stockBadge}</td>
                </tr>
            `;
            })
            .join('');
    }

    const tableBadgeEl = document.getElementById('rep-table-badge');
    if (tableBadgeEl) tableBadgeEl.textContent = `${prodList.length} mặt hàng`;

    const footer = document.getElementById('rep-table-footer');
    if (footer) {
        footer.innerHTML = renderHTML`
            <div class="flex items-center space-x-4">
                <span>Tổng mặt hàng phát sinh: <strong class="text-gray-900">${prodList.length}</strong></span>
                <span>Tổng số lượng bán: <strong class="text-gray-900">${totalQtySold} SP</strong></span>
            </div>
            <div class="flex items-center space-x-4">
                <span>Doanh thu: <strong class="text-[#E04F16]">${formatVND(totalProdRev)} đ</strong></span>
                <span>Lợi nhuận gộp: <strong class="text-emerald-600">${prodList.some((p) => p.unknownCost) ? 'Thiếu giá vốn lịch sử' : formatVND(totalProdProfit) + ' đ'}</strong></span>
                <span>Tỷ suất TB: <strong class="text-gray-900">${prodList.some((p) => p.unknownCost) ? '—' : avgMargin + '%'}</strong></span>
            </div>
        `;
    }
}

function renderCashflowReportTab(
    data,
    currentBranch,
    branchProducts,
    dateFilter,
    customFrom,
    customTo
) {
    const isAll =
        currentBranch ===
        (typeof ALL_BRANCHES !== 'undefined' ? ALL_BRANCHES : 'Toàn bộ chi nhánh');
    const branchCashbook = (data.cashbook || []).filter(
        (c) => isAll || (c.branch || FALLBACK_BRANCH) === currentBranch
    );
    const validCashbook = branchCashbook.filter((c) =>
        matchesDateFilter(c.time, dateFilter, customFrom, customTo)
    );

    const thuList = validCashbook.filter((c) => c.type === 'thu');
    const chiList = validCashbook.filter((c) => c.type === 'chi');
    const totalThu = thuList.reduce((a, b) => a + (b.amount || 0), 0);
    const totalChi = chiList.reduce((a, b) => a + (b.amount || 0), 0);
    const netCash = totalThu - totalChi;

    const allThu = branchCashbook
        .filter((c) => c.type === 'thu')
        .reduce((a, b) => a + (b.amount || 0), 0);
    const allChi = branchCashbook
        .filter((c) => c.type === 'chi')
        .reduce((a, b) => a + (b.amount || 0), 0);
    const allBalance = allThu - allChi;

    // 1. KPI Cards
    updateKpiCard(
        1,
        '',
        'Tổng thu trong kỳ',
        `${formatVND(totalThu)} đ`,
        renderHTML`<span class="text-blue-600 font-semibold">${thuList.length} phiếu thu</span>`,
        'bg-blue-500/15 text-[#E04F16]'
    );
    updateKpiCard(
        2,
        '',
        'Tổng chi trong kỳ',
        `${formatVND(totalChi)} đ`,
        renderHTML`<span class="text-rose-600 font-semibold">${chiList.length} phiếu chi</span>`,
        'bg-rose-500/15 text-rose-600'
    );
    updateKpiCard(
        3,
        '',
        'Dòng tiền ròng (Thu - Chi)',
        `${netCash >= 0 ? '+' : ''}${formatVND(netCash)} đ`,
        renderHTML`<span class="${netCash >= 0 ? 'text-emerald-600' : 'text-rose-600'} font-semibold">${netCash >= 0 ? 'Thặng dư tiền mặt' : 'Thâm hụt dòng tiền'}</span>`,
        netCash >= 0 ? 'bg-emerald-500/15 text-emerald-600' : 'bg-rose-500/15 text-rose-600'
    );
    updateKpiCard(
        4,
        '',
        'Tồn quỹ chi nhánh',
        `${formatVND(allBalance)} đ`,
        renderHTML`<span class="font-semibold text-gray-800">Toàn bộ quỹ tích lũy</span>`,
        'bg-amber-500/15 text-amber-600'
    );

    // 2. Chart Titles & Legends
    const mainTitleEl = document.getElementById('rep-main-chart-title');
    if (mainTitleEl) mainTitleEl.textContent = 'Biến động Dòng tiền Thu & Chi theo ngày';
    const mainLegendEl = document.getElementById('rep-main-chart-legend');
    if (mainLegendEl) {
        mainLegendEl.innerHTML = renderHTML`
            <span class="inline-flex items-center space-x-1.5"><span class="w-2.5 h-2.5 rounded-sm bg-[#FE9F43]"></span><span>Tiền thu</span></span>
            <span class="inline-flex items-center space-x-1.5"><span class="w-2.5 h-2.5 rounded-sm bg-rose-500"></span><span>Tiền chi</span></span>
        `;
    }

    const sideTitleEl = document.getElementById('rep-side-chart-title');
    if (sideTitleEl) {
        sideTitleEl.textContent = 'Phát sinh theo phương thức (Thu + Chi)';
        sideTitleEl.title =
            'Tổng giá trị giao dịch phát sinh (cả Thu và Chi) phân loại theo phương thức';
    }
    const sideBadgeEl = document.getElementById('rep-side-chart-badge');
    if (sideBadgeEl) sideBadgeEl.textContent = 'Tổng phát sinh';

    // 3. Main Chart: Group cashflow by day
    const dayMap = Object.create(null);
    validCashbook.forEach((c) => {
        const d = parseRecordDate(c.time);
        const dayKey = d
            ? `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`
            : 'Khác';
        if (!dayMap[dayKey]) {
            dayMap[dayKey] = { dayKey, dateObj: d || new Date(0), thu: 0, chi: 0 };
        }
        if (c.type === 'thu') dayMap[dayKey].thu += c.amount || 0;
        else dayMap[dayKey].chi += c.amount || 0;
    });

    const daysSorted = Object.values(dayMap).sort((a, b) => a.dateObj - b.dateObj);
    const chartItems = daysSorted.map((d) => ({
        label: d.dayKey.slice(0, 5),
        fullName: d.dayKey,
        val1: d.thu,
        val2: d.chi
    }));
    renderDualBarChart(
        'rep-main-chart-container',
        chartItems,
        'Tiền thu',
        'bg-[#FE9F43]',
        'Tiền chi',
        'bg-rose-500'
    );

    // 4. Side Chart: Method / Category
    let transferAmount = 0;
    let cashAmount = 0;
    let cardAmount = 0;
    let unknownAmount = 0;
    validCashbook.forEach((c) => {
        const norm = normalizePaymentMethod(c.method);
        const amt = Number(c.amount) || 0;
        if (norm === 'transfer') transferAmount += amt;
        else if (norm === 'cash') cashAmount += amt;
        else if (norm === 'card') cardAmount += amt;
        else unknownAmount += amt;
    });

    const cashbookBreakdown = [
        {
            label: 'Chuyển khoản ngân hàng',
            value: transferAmount,
            dotClass: 'bg-[#FE9F43]',
            barClass: 'bg-[#FE9F43]'
        },
        {
            label: 'Tiền mặt tại quầy',
            value: cashAmount,
            dotClass: 'bg-emerald-500',
            barClass: 'bg-emerald-500'
        },
        {
            label: 'Thẻ / POS',
            value: cardAmount,
            dotClass: 'bg-indigo-600',
            barClass: 'bg-indigo-600'
        }
    ];
    if (unknownAmount > 0) {
        cashbookBreakdown.push({
            label: 'Phương thức khác / Chưa xác định',
            value: unknownAmount,
            dotClass: 'bg-gray-400',
            barClass: 'bg-gray-400'
        });
    }

    renderBreakdownBars('rep-breakdown-container', cashbookBreakdown);

    // 5. Table Rendering
    const tableTitleEl = document.getElementById('rep-table-title');
    if (tableTitleEl) tableTitleEl.textContent = 'Sổ nhật ký thu chi chi tiết';

    const thead = document.getElementById('rep-table-thead');
    if (thead) {
        thead.innerHTML = renderHTML`
            <tr class="bg-gray-100/80 text-gray-700 font-bold border-b border-gray-200">
                <th class="py-2.5 px-3">Mã phiếu</th>
                <th class="py-2.5 px-3">Thời gian</th>
                <th class="py-2.5 px-3 text-center">Loại phiếu</th>
                <th class="py-2.5 px-3">Khoản mục</th>
                <th class="py-2.5 px-3">Người nộp / nhận</th>
                <th class="py-2.5 px-3">Phương thức</th>
                <th class="py-2.5 px-3 text-right">Số tiền</th>
                <th class="py-2.5 px-3">Ghi chú</th>
            </tr>
        `;
    }

    const sortedCashbook = [...validCashbook].sort((a, b) => {
        const da = parseRecordDate(a.time) || new Date(0);
        const db = parseRecordDate(b.time) || new Date(0);
        return db - da;
    });

    const tbody = document.getElementById('rep-table-tbody');
    if (tbody) {
        tbody.innerHTML = sortedCashbook
            .map((c) => {
                const isThu = c.type === 'thu';
                const typeBadge = isThu
                    ? trustedHTML('<span class="kv-badge kv-badge-success">Thu tiền</span>')
                    : trustedHTML('<span class="kv-badge kv-badge-danger">Chi tiền</span>');
                const amtColor = isThu ? 'text-blue-600' : 'text-rose-600';
                const amtPrefix = isThu ? '+' : '-';

                return renderHTML`
                <tr class="hover:bg-blue-50/40 transition-colors">
                    <td class="py-2.5 px-3 font-semibold text-[#E04F16] font-mono text-[12px]">${c.code}</td>
                    <td class="py-2.5 px-3 text-gray-600 font-mono text-[12px]">${c.time}</td>
                    <td class="py-2.5 px-3 text-center">${typeBadge}</td>
                    <td class="py-2.5 px-3 font-medium text-gray-900">${c.category || 'Khác'}</td>
                    <td class="py-2.5 px-3 text-gray-700 font-medium">${c.person || '-'}</td>
                    <td class="py-2.5 px-3 text-gray-600 text-[12px]">${c.method || 'Tiền mặt'}</td>
                    <td class="py-2.5 px-3 text-right font-bold tabular-nums ${amtColor}">${amtPrefix}${formatVND(c.amount)} đ</td>
                    <td class="py-2.5 px-3 text-gray-500 text-[12px] max-w-[200px] truncate" title="${c.note || ''}">${c.note || '-'}</td>
                </tr>
            `;
            })
            .join('');
    }

    const tableBadgeEl = document.getElementById('rep-table-badge');
    if (tableBadgeEl) tableBadgeEl.textContent = `${sortedCashbook.length} phiếu`;

    const footer = document.getElementById('rep-table-footer');
    if (footer) {
        footer.innerHTML = renderHTML`
            <div class="flex items-center space-x-4">
                <span>Tổng thu: <strong class="text-blue-600">+${formatVND(totalThu)} đ</strong></span>
                <span>Tổng chi: <strong class="text-rose-600">-${formatVND(totalChi)} đ</strong></span>
            </div>
            <div class="flex items-center space-x-4">
                <span>Chênh lệch ròng: <strong class="${netCash >= 0 ? 'text-emerald-600' : 'text-rose-600'}">${netCash >= 0 ? '+' : ''}${formatVND(netCash)} đ</strong></span>
                <span>Tồn quỹ hiện tại: <strong class="text-gray-900">${formatVND(allBalance)} đ</strong></span>
            </div>
        `;
    }
}

// Báo cáo Lãi lỗ (P&L): doanh thu thuần − giá vốn − chi phí hoạt động = lợi nhuận trước thuế.
// Hiển thị số "tạm tính" vì chưa trừ thuế TNDN, khấu hao và chi phí phân bổ.
function renderPnlReportTab(data, currentBranch, branchProducts, dateFilter, customFrom, customTo) {
    const figures = computeSalesFigures(data, currentBranch, dateFilter, customFrom, customTo);
    const expenses = computeOperatingExpenses(
        data,
        currentBranch,
        dateFilter,
        customFrom,
        customTo
    );
    const netProfit = figures.grossProfit - expenses.total;
    const netMargin =
        figures.netRevenue > 0 ? ((netProfit / figures.netRevenue) * 100).toFixed(1) : '—';
    const expenseRatio =
        figures.netRevenue > 0 ? ((expenses.total / figures.netRevenue) * 100).toFixed(1) : '—';

    // 1. KPI Cards
    updateKpiCard(
        1,
        '₫',
        'Doanh thu thuần',
        `${formatVND(figures.netRevenue)} đ`,
        renderHTML`<span class="text-emerald-600 font-semibold">Đã trừ trả hàng (${formatVND(figures.totalReturns)} đ)</span>`,
        'bg-blue-500/15 text-[#E04F16]'
    );
    updateKpiCard(
        2,
        '',
        'Lợi nhuận gộp',
        figures.unknownCost ? 'Thiếu giá vốn lịch sử' : `${formatVND(figures.grossProfit)} đ`,
        renderHTML`Tỷ suất: <span class="font-bold text-[#E04F16]">${figures.unknownCost ? '—' : figures.margin + '%'}</span>`,
        'bg-emerald-500/15 text-emerald-600'
    );
    updateKpiCard(
        3,
        '',
        'Chi phí hoạt động',
        `${formatVND(expenses.total)} đ`,
        renderHTML`<span class="font-semibold text-gray-800">${expenses.count}</span> phiếu chi · ${expenseRatio}% doanh thu`,
        'bg-amber-500/15 text-amber-600'
    );
    updateKpiCard(
        4,
        '',
        'Lợi nhuận trước thuế (tạm tính)',
        figures.unknownCost
            ? 'Thiếu giá vốn lịch sử'
            : `${netProfit >= 0 ? '' : '-'}${formatVND(Math.abs(netProfit))} đ`,
        renderHTML`Biên LN: <span class="font-bold ${figures.unknownCost ? 'text-amber-600' : netProfit >= 0 ? 'text-emerald-600' : 'text-rose-600'}">${figures.unknownCost ? '—' : netMargin + '%'}</span>`,
        figures.unknownCost
            ? 'bg-amber-500/15 text-amber-600'
            : netProfit >= 0
              ? 'bg-emerald-500/15 text-emerald-600'
              : 'bg-rose-500/15 text-rose-600'
    );

    // 2. Chart Titles & Legends
    const mainTitleEl = document.getElementById('rep-main-chart-title');
    if (mainTitleEl)
        mainTitleEl.textContent = 'Xu hướng Doanh thu & Lợi nhuận trước thuế (tạm tính)';
    const mainLegendEl = document.getElementById('rep-main-chart-legend');
    if (mainLegendEl) {
        mainLegendEl.innerHTML = renderHTML`
            <span class="inline-flex items-center space-x-1.5"><span class="w-2.5 h-2.5 rounded-sm bg-[#FE9F43]"></span><span>Doanh thu thuần</span></span>
            <span class="inline-flex items-center space-x-1.5"><span class="w-2.5 h-2.5 rounded-sm bg-emerald-500"></span><span>LN trước thuế (tạm tính)</span></span>
        `;
    }
    const sideTitleEl = document.getElementById('rep-side-chart-title');
    if (sideTitleEl) sideTitleEl.textContent = 'Cơ cấu chi phí hoạt động';
    const sideBadgeEl = document.getElementById('rep-side-chart-badge');
    if (sideBadgeEl) sideBadgeEl.textContent = 'Theo nhóm';

    // 3. Main Chart: doanh thu thuần và lợi nhuận ròng theo ngày
    const pad2 = (n) => String(n).padStart(2, '0');
    const dayMap = Object.create(null);
    const ensureDay = (dateObj) => {
        const key = dateObj
            ? `${pad2(dateObj.getDate())}/${pad2(dateObj.getMonth() + 1)}/${dateObj.getFullYear()}`
            : 'Khác';
        if (!dayMap[key]) {
            dayMap[key] = {
                dayKey: key,
                dateObj: dateObj || new Date(0),
                gross: 0,
                cost: 0,
                returns: 0,
                expense: 0,
                count: 0,
                unknownCost: false
            };
        }
        return dayMap[key];
    };
    figures.validInvoices.forEach((inv) => {
        const bucket = ensureDay(parseRecordDate(inv.time));
        bucket.gross += inv.total || 0;
        bucket.count += 1;
        (inv.items || []).forEach((item) => {
            bucket.cost += (item.costPrice ?? 0) * item.qty;
            bucket.unknownCost ||= item.costPrice == null;
        });
    });
    figures.validReturns.forEach((ret) => {
        const bucket = ensureDay(parseRecordDate(ret.time));
        bucket.returns += ret.returnValue ?? ret.totalRefund ?? 0;
        (ret.items || []).forEach((item) => {
            bucket.cost -= (item.costPrice ?? 0) * item.qty;
            bucket.unknownCost ||= item.costPrice == null;
        });
    });
    expenses.validCashbook.forEach((c) => {
        if (!isOperatingExpenseChi(c)) return;
        const bucket = ensureDay(parseRecordDate(c.time));
        bucket.expense += Number(c.amount) || 0;
    });

    const daysSorted = Object.values(dayMap).sort((a, b) => a.dateObj - b.dateObj);
    const chartItems = daysSorted.map((d) => {
        const net = d.gross - d.returns;
        return {
            label: d.dayKey.slice(0, 5),
            fullName: d.dayKey,
            val1: net,
            val2: d.unknownCost ? null : net - d.cost - d.expense
        };
    });
    renderDualBarChart(
        'rep-main-chart-container',
        chartItems,
        'Doanh thu thuần',
        'bg-[#FE9F43]',
        'LN trước thuế (tạm tính)',
        'bg-emerald-500'
    );

    // 4. Side Chart: cơ cấu chi phí hoạt động
    const expenseBreakdown = OPERATING_EXPENSE_CATEGORIES.map((cat) => {
        const colors = {
            'Chi phí mặt bằng': 'bg-amber-500',
            'Chi phí lương nhân viên': 'bg-[#FE9F43]',
            'Chi phí vận chuyển': 'bg-indigo-600',
            'Chi phí điện nước & mạng': 'bg-emerald-500',
            'Chi khác': 'bg-gray-400'
        };
        return {
            label: cat,
            value: expenses.byCategory[cat] || 0,
            dotClass: colors[cat],
            barClass: colors[cat]
        };
    }).filter((item) => item.value > 0);
    if (expenses.unclassified > 0) {
        expenseBreakdown.push({
            label: 'Chi chưa phân loại (cần xem lại)',
            value: expenses.unclassified,
            dotClass: 'bg-rose-500',
            barClass: 'bg-rose-500'
        });
    }
    renderBreakdownBars('rep-breakdown-container', expenseBreakdown);

    // 5. Table: Báo cáo kết quả kinh doanh
    const tableTitleEl = document.getElementById('rep-table-title');
    if (tableTitleEl) tableTitleEl.textContent = 'Báo cáo kết quả kinh doanh (Lãi lỗ)';
    const thead = document.getElementById('rep-table-thead');
    if (thead) {
        thead.innerHTML = renderHTML`
            <tr class="bg-gray-100/80 text-gray-700 font-bold border-b border-gray-200">
                <th class="py-2.5 px-3">Khoản mục</th>
                <th class="py-2.5 px-3">Ghi chú</th>
                <th class="py-2.5 px-3 text-right">Số tiền</th>
            </tr>
        `;
    }

    const rows = [];
    rows.push({ kind: 'header', label: 'Doanh thu' });
    rows.push({
        kind: 'line',
        label: 'Doanh thu bán hàng',
        note: 'Đã trừ giảm giá trên hóa đơn',
        value: figures.grossRevenue
    });
    rows.push({
        kind: 'line',
        label: 'Hàng bán trả lại',
        note: `${figures.returnsCount} phiếu trả hàng`,
        value: -figures.totalReturns
    });
    rows.push({ kind: 'subtotal', label: 'Doanh thu thuần', value: figures.netRevenue });
    rows.push({ kind: 'header', label: 'Giá vốn' });
    rows.push({
        kind: 'line',
        label: 'Giá vốn hàng bán thuần',
        note: 'Theo giá vốn lịch sử từng dòng',
        value: -figures.totalCost,
        unknown: figures.unknownCost
    });
    rows.push({
        kind: 'subtotal',
        label: 'Lợi nhuận gộp',
        note: figures.unknownCost ? 'Thiếu giá vốn lịch sử' : `Tỷ suất ${figures.margin}%`,
        value: figures.grossProfit,
        unknown: figures.unknownCost
    });
    rows.push({ kind: 'header', label: 'Chi phí hoạt động' });
    OPERATING_EXPENSE_CATEGORIES.forEach((cat) => {
        const value = expenses.byCategory[cat] || 0;
        if (value > 0) rows.push({ kind: 'line', label: cat, value: -value });
    });
    if (expenses.unclassified > 0) {
        rows.push({
            kind: 'line',
            label: 'Chi chưa phân loại',
            note: 'Cần xem lại trong Sổ quỹ',
            value: -expenses.unclassified,
            warn: true
        });
    }
    rows.push({
        kind: 'subtotal',
        label: 'Tổng chi phí hoạt động',
        note: `${expenses.count} phiếu chi`,
        value: -expenses.total
    });
    rows.push({ kind: 'header', label: 'Kết quả' });
    rows.push({
        kind: 'total',
        label: 'Lợi nhuận trước thuế (tạm tính)',
        note: 'Chưa trừ thuế, khấu hao và chi phí phân bổ',
        value: netProfit,
        unknown: figures.unknownCost
    });

    const valueHtml = (row) => {
        if (row.unknown) return '<span class="font-semibold text-amber-600">Chưa xác định</span>';
        const v = Number(row.value) || 0;
        const color = v < 0 ? 'text-rose-600' : v > 0 ? 'text-emerald-600' : 'text-gray-500';
        return `<span class="${color}">${formatVND(v)} đ</span>`;
    };

    const tbody = document.getElementById('rep-table-tbody');
    if (tbody) {
        tbody.innerHTML = rows
            .map((row) => {
                if (row.kind === 'header') {
                    return renderHTML`
                        <tr class="bg-gray-50/80">
                            <td colspan="3" class="py-2 px-3 text-[11px] font-bold uppercase tracking-wider text-gray-500">${row.label}</td>
                        </tr>
                    `;
                }
                const bold = row.kind === 'subtotal' || row.kind === 'total';
                const indent = row.kind === 'line' ? 'pl-6' : '';
                const base =
                    row.kind === 'total'
                        ? row.unknown
                            ? 'bg-amber-50/60'
                            : (Number(row.value) || 0) < 0
                              ? 'bg-rose-50/60'
                              : 'bg-emerald-50/50'
                        : bold
                          ? 'bg-gray-50/50'
                          : '';
                return renderHTML`
                    <tr class="hover:bg-blue-50/40 transition-colors ${base}">
                        <td class="py-2.5 px-3 ${indent} ${bold ? 'font-bold text-gray-900' : 'text-gray-700'}">${row.label}</td>
                        <td class="py-2.5 px-3 text-gray-500 text-[12px] ${row.warn ? 'text-rose-500 font-semibold' : ''}">${row.note || ''}</td>
                        <td class="py-2.5 px-3 text-right tabular-nums ${bold ? 'font-bold' : 'font-medium'}">${trustedHTML(valueHtml(row))}</td>
                    </tr>
                `;
            })
            .join('');
    }

    const tableBadgeEl = document.getElementById('rep-table-badge');
    if (tableBadgeEl)
        tableBadgeEl.textContent = `${figures.invoicesCount} đơn · ${expenses.count} phiếu chi`;

    const footer = document.getElementById('rep-table-footer');
    if (footer) {
        footer.innerHTML = renderHTML`
            <div class="flex items-center gap-2 flex-wrap">
                <span class="text-[11.5px] text-gray-500">Lợi nhuận trước thuế là số <strong>tạm tính</strong>: chưa trừ thuế TNDN, khấu hao, chi phí phân bổ và các khoản chưa ghi nhận.</span>
                ${expenses.unclassified > 0 ? renderHTML`<span class="kv-badge kv-badge-warning text-[11px]">Còn ${formatVND(expenses.unclassified)} đ chi chưa phân loại</span>` : ''}
                ${figures.unknownCost ? renderHTML`<span class="kv-badge kv-badge-warning text-[11px]">Thiếu giá vốn lịch sử</span>` : ''}
            </div>
        `;
    }
}

function renderInventoryReportTab(data, currentBranch, branchProducts, dateFilter) {
    const products = branchProducts.filter((p) => p.status === 'active');

    const totalStockQty = products.reduce((a, b) => a + (b.stock || 0), 0);
    const costValue = (p) => p.costValue ?? (p.stock || 0) * (p.costPrice || 0);
    const retailValue = (p) =>
        p.retailValue ??
        (p.hasImei
            ? (p.imeis || []).reduce(
                  (sum, serial) =>
                      sum + (Number(p.imeiDetails?.[serial]?.salePrice ?? p.price) || 0),
                  0
              )
            : (p.stock || 0) * (p.price || 0));
    const totalCostVal = products.reduce((sum, p) => sum + costValue(p), 0);
    const totalRetailVal = products.reduce((sum, p) => sum + retailValue(p), 0);
    const potentialProfit = totalRetailVal - totalCostVal;
    const invMargin =
        totalRetailVal > 0 ? ((potentialProfit / totalRetailVal) * 100).toFixed(1) : '0.0';

    const lowStock = products.filter(
        (p) => (p.stock || 0) <= (p.minStock || 0) && (p.stock || 0) > 0
    );
    const outOfStock = products.filter((p) => (p.stock || 0) <= 0);
    const goodStock = products.filter((p) => (p.stock || 0) > (p.minStock || 0));
    const warningCount = lowStock.length + outOfStock.length;

    // 1. KPI Cards
    updateKpiCard(
        1,
        '',
        'Giá trị tồn theo vốn',
        `${formatVND(totalCostVal)} đ`,
        renderHTML`<span class="font-semibold text-gray-700">${products.length} mặt hàng</span> (${totalStockQty} SP)`,
        'bg-blue-500/15 text-[#E04F16]'
    );
    updateKpiCard(
        2,
        '',
        'Giá trị tồn theo giá bán',
        `${formatVND(totalRetailVal)} đ`,
        `Doanh số tiềm năng`,
        'bg-emerald-500/15 text-emerald-600'
    );
    updateKpiCard(
        3,
        '',
        'Lợi nhuận gộp kho ước tính',
        `${formatVND(potentialProfit)} đ`,
        renderHTML`Biên LN kho: <span id="rep-margin" class="font-bold text-[#E04F16]">${invMargin}%</span>`,
        'bg-[#FFF6EE] text-[#E04F16]'
    );
    updateKpiCard(
        4,
        '',
        'Cảnh báo dưới định mức',
        `${warningCount} mặt hàng`,
        renderHTML`<span class="text-rose-600 font-semibold">${outOfStock.length} hết hàng</span> · <span class="text-amber-600 font-semibold">${lowStock.length} sắp hết</span>`,
        'bg-amber-500/15 text-amber-600'
    );

    // 2. Chart Titles & Legends
    const mainTitleEl = document.getElementById('rep-main-chart-title');
    if (mainTitleEl) mainTitleEl.textContent = 'Giá trị tồn kho theo Nhóm hàng (Giá vốn)';
    const mainLegendEl = document.getElementById('rep-main-chart-legend');
    if (mainLegendEl) {
        mainLegendEl.innerHTML = renderHTML`
            <span class="inline-flex items-center space-x-1.5"><span class="w-2.5 h-2.5 rounded-sm bg-[#FE9F43]"></span><span>Giá trị vốn tồn kho</span></span>
        `;
    }

    const sideTitleEl = document.getElementById('rep-side-chart-title');
    if (sideTitleEl) sideTitleEl.textContent = 'Trạng thái Định mức kho';
    const sideBadgeEl = document.getElementById('rep-side-chart-badge');
    if (sideBadgeEl) sideBadgeEl.textContent = 'Định mức';

    // 3. Main Chart: Category stock value
    const catMap = Object.create(null);
    products.forEach((p) => {
        const val = costValue(p);
        catMap[p.category] = (catMap[p.category] || 0) + val;
    });

    const catChartItems = Object.entries(catMap).map(([name, val]) => ({
        label: name,
        fullName: name,
        subLabel: 'Giá trị vốn tồn',
        value: val
    }));
    renderSingleBarChart('rep-main-chart-container', catChartItems, 'bg-[#FE9F43]');

    // 4. Side Chart: Stock Status Breakdown
    renderBreakdownBars('rep-breakdown-container', [
        {
            label: 'Đủ hàng an toàn (> Min)',
            value: goodStock.length,
            unit: 'SP',
            dotClass: 'bg-emerald-500',
            barClass: 'bg-emerald-500'
        },
        {
            label: 'Sắp hết hàng (≤ Min)',
            value: lowStock.length,
            unit: 'SP',
            dotClass: 'bg-amber-500',
            barClass: 'bg-amber-500'
        },
        {
            label: 'Hết hàng (Hết sạch)',
            value: outOfStock.length,
            unit: 'SP',
            dotClass: 'bg-rose-500',
            barClass: 'bg-rose-500'
        }
    ]);

    // 5. Table Rendering
    const tableTitleEl = document.getElementById('rep-table-title');
    if (tableTitleEl) tableTitleEl.textContent = 'Báo cáo chi tiết định mức tồn kho & giá trị hàng';

    const thead = document.getElementById('rep-table-thead');
    if (thead) {
        thead.innerHTML = renderHTML`
            <tr class="bg-gray-100/80 text-gray-700 font-bold border-b border-gray-200">
                <th class="py-2.5 px-3">Mã SKU</th>
                <th class="py-2.5 px-3">Tên hàng hóa</th>
                <th class="py-2.5 px-3">Nhóm hàng</th>
                <th class="py-2.5 px-3 text-center">Tồn kho</th>
                <th class="py-2.5 px-3 text-center">Định mức</th>
                <th class="py-2.5 px-3 text-right">Giá vốn</th>
                <th class="py-2.5 px-3 text-right">Giá bán</th>
                <th class="py-2.5 px-3 text-right">Giá trị vốn tồn</th>
                <th class="py-2.5 px-3 text-center">Trạng thái</th>
            </tr>
        `;
    }

    const sortedProducts = [...products].sort((a, b) => {
        const aWarn = a.stock <= 0 ? 2 : a.stock <= a.minStock ? 1 : 0;
        const bWarn = b.stock <= 0 ? 2 : b.stock <= b.minStock ? 1 : 0;
        if (bWarn !== aWarn) return bWarn - aWarn;
        return costValue(b) - costValue(a);
    });

    const tbody = document.getElementById('rep-table-tbody');
    if (tbody) {
        tbody.innerHTML = sortedProducts
            .map((p) => {
                const valCost = costValue(p);
                let badgeHtml = '';
                if (p.stock <= 0) {
                    badgeHtml = trustedHTML(
                        '<span class="kv-badge kv-badge-danger">Hết hàng</span>'
                    );
                } else if (p.stock <= p.minStock) {
                    badgeHtml = trustedHTML(
                        '<span class="kv-badge kv-badge-warning">Sắp hết</span>'
                    );
                } else {
                    badgeHtml = trustedHTML(
                        '<span class="kv-badge kv-badge-success">Đủ hàng</span>'
                    );
                }

                return renderHTML`
                <tr class="hover:bg-blue-50/40 transition-colors">
                    <td class="py-2.5 px-3 font-semibold text-[#E04F16] font-mono text-[12px]">${p.code}</td>
                    <td class="py-2.5 px-3 font-semibold text-gray-900 max-w-[260px] truncate" title="${p.name}">${p.name}</td>
                    <td class="py-2.5 px-3 text-gray-600 text-[12px]">${p.category}</td>
                    <td class="py-2.5 px-3 text-center font-bold ${p.stock <= 0 ? 'text-rose-600' : p.stock <= p.minStock ? 'text-amber-600' : 'text-gray-800'}" title="${p.branchBreakdown || ''}">${p.stock || 0}</td>
                    <td class="py-2.5 px-3 text-center text-gray-500 font-medium">${p.minStock || 0}</td>
                    <td class="py-2.5 px-3 text-right font-medium text-gray-600 tabular-nums">${formatVND(p.costPrice)} đ</td>
                    <td class="py-2.5 px-3 text-right font-medium text-gray-800 tabular-nums">${formatVND(p.price)} đ</td>
                    <td class="py-2.5 px-3 text-right font-bold text-[#E04F16] tabular-nums">${formatVND(valCost)} đ</td>
                    <td class="py-2.5 px-3 text-center">${badgeHtml}</td>
                </tr>
            `;
            })
            .join('');
    }

    const tableBadgeEl = document.getElementById('rep-table-badge');
    if (tableBadgeEl) tableBadgeEl.textContent = `${sortedProducts.length} mặt hàng`;

    const footer = document.getElementById('rep-table-footer');
    if (footer) {
        footer.innerHTML = renderHTML`
            <div class="flex items-center space-x-4">
                <span>Tổng tồn kho: <strong class="text-gray-900">${totalStockQty} SP</strong></span>
                <span>Mặt hàng cảnh báo: <strong class="${warningCount > 0 ? 'text-rose-600' : 'text-gray-900'}">${warningCount}</strong></span>
            </div>
            <div class="flex items-center space-x-4">
                <span>Tổng vốn tồn: <strong class="text-[#E04F16]">${formatVND(totalCostVal)} đ</strong></span>
                <span>Tổng giá trị bán: <strong class="text-emerald-600">${formatVND(totalRetailVal)} đ</strong></span>
            </div>
        `;
    }
}
