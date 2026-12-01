(function (root) {
  'use strict';

  const { CHART_PALETTE, MONTH_SHORT } = root.OurFinances.constants;
  const { formatCentavos } = root.OurFinances.calculations;

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatCompactPeso(centavos) {
    const pesos = centavos / 100;
    const abs = Math.abs(pesos);
    const sign = pesos < 0 ? '-' : '';
    if (abs >= 1_000_000) return `${sign}₱${(abs / 1_000_000).toFixed(1)}M`;
    if (abs >= 1_000) return `${sign}₱${(abs / 1_000).toFixed(abs >= 10_000 ? 0 : 1)}k`;
    return `${sign}₱${Math.round(abs)}`;
  }

  /**
   * Renders a native SVG Doughnut chart + category breakdown bars into a target container.
   */
  function renderCategoryBreakdownChart(container, breakdown) {
    if (!container) return;

    if (!breakdown || breakdown.categories.length === 0 || breakdown.totalExpensesCentavos === 0) {
      container.innerHTML = `
        <div class="empty-state">
          <p>No expenses recorded for this period yet. Add an expense to see category distribution.</p>
        </div>
      `;
      return;
    }

    const radius = 64;
    const circumference = 2 * Math.PI * radius;
    let cumulativeFraction = 0;

    const segments = breakdown.categories.map((cat, idx) => {
      const color = CHART_PALETTE[idx % CHART_PALETTE.length];
      const fraction = cat.totalCentavos / breakdown.totalExpensesCentavos;
      const strokeLength = Math.max(fraction * circumference, 1.5);
      const offset = -cumulativeFraction * circumference;
      cumulativeFraction += fraction;

      return {
        ...cat,
        color,
        strokeLength,
        offset
      };
    });

    const circlesSvg = segments
      .map(
        (seg) => `
          <circle
            cx="90"
            cy="90"
            r="${radius}"
            fill="none"
            stroke="${seg.color}"
            stroke-width="18"
            stroke-dasharray="${seg.strokeLength.toFixed(2)} ${circumference.toFixed(2)}"
            stroke-dashoffset="${seg.offset.toFixed(2)}"
            transform="rotate(-90 90 90)"
          >
            <title>${escapeHtml(seg.name)}: ${escapeHtml(formatCentavos(seg.totalCentavos))} (${seg.percentage.toFixed(1)}%)</title>
          </circle>
        `
      )
      .join('');

    const barsHtml = segments
      .map(
        (seg) => `
          <div class="breakdown-item">
            <div class="breakdown-head">
              <span class="breakdown-name">
                <span class="color-swatch" style="background:${seg.color}"></span>
                <span>${escapeHtml(seg.name)}${seg.isArchived ? ' (Archived)' : ''}</span>
              </span>
              <span class="breakdown-values">
                ${escapeHtml(formatCentavos(seg.totalCentavos))} &middot; ${seg.percentage.toFixed(1)}%
              </span>
            </div>
            <div class="breakdown-bar-track">
              <div class="breakdown-bar-fill" style="width:${Math.min(100, Math.max(2, seg.percentage)).toFixed(1)}%; background:${seg.color};"></div>
            </div>
          </div>
        `
      )
      .join('');

    container.innerHTML = `
      <div class="donut-layout">
        <div class="donut-wrap">
          <svg viewBox="0 0 180 180" class="chart-svg" role="img" aria-label="Expense distribution by category">
            <circle cx="90" cy="90" r="${radius}" fill="none" stroke="var(--divider)" stroke-width="18"></circle>
            ${circlesSvg}
            <text x="90" y="84" text-anchor="middle" fill="var(--text-muted)" font-size="11" font-weight="500">Total spent</text>
            <text x="90" y="103" text-anchor="middle" fill="var(--text-primary)" font-size="14" font-weight="600">${escapeHtml(formatCompactPeso(breakdown.totalExpensesCentavos))}</text>
          </svg>
        </div>
        <div class="donut-legend breakdown-list">
          ${barsHtml}
        </div>
      </div>
    `;
  }

  /**
   * Renders a native SVG 12-month savings bar + optional line trend chart.
   * Visually differentiates Complete, Incomplete (hatched provisional), and Unrecorded months.
   */
  function renderMonthlySavingsChart(container, monthSummaries, options = {}) {
    if (!container) return;
    const { showTrendLine = false, selectedMonth = null, chartLabel = 'Monthly savings chart' } = options;

    const width = 760;
    const height = 270;
    const padLeft = 64;
    const padRight = 20;
    const padTop = 24;
    const padBottom = 42;
    const plotW = width - padLeft - padRight;
    const plotH = height - padTop - padBottom;

    const activeValues = monthSummaries
      .filter((m) => m.status !== 'unrecorded')
      .map((m) => m.monthlySavingsCentavos);

    let maxVal = Math.max(100000, ...activeValues, 0);
    let minVal = Math.min(0, ...activeValues);
    if (maxVal === minVal) maxVal = minVal + 100000;

    // Add 12% visual headroom
    const span = maxVal - minVal;
    maxVal += Math.round(span * 0.12);
    if (minVal < 0) minVal -= Math.round(span * 0.12);

    const valueToY = (val) => padTop + ((maxVal - val) / (maxVal - minVal)) * plotH;
    const zeroY = valueToY(0);
    const colW = plotW / 12;
    const barW = Math.min(34, colW * 0.56);

    const gridTicks = [maxVal, Math.round((maxVal + minVal) / 2), 0];
    if (minVal < 0) gridTicks.push(minVal);
    const uniqueTicks = Array.from(new Set(gridTicks)).sort((a, b) => b - a);

    const gridSvg = uniqueTicks
      .map((val) => {
        const y = valueToY(val).toFixed(1);
        const isZero = val === 0;
        return `
          <line x1="${padLeft}" y1="${y}" x2="${width - padRight}" y2="${y}"
            stroke="${isZero ? 'var(--border-strong)' : 'var(--divider)'}"
            stroke-width="${isZero ? '1.2' : '1'}"
            stroke-dasharray="${isZero ? 'none' : '4 4'}" />
          <text x="${padLeft - 8}" y="${Number(y) + 4}" text-anchor="end" fill="var(--text-muted)" font-size="10.5" font-weight="500">
            ${escapeHtml(formatCompactPeso(val))}
          </text>
        `;
      })
      .join('');

    const patternId = `hatch_${Math.random().toString(36).slice(2, 8)}`;

    const barsSvg = monthSummaries
      .map((m, idx) => {
        const cx = padLeft + colW * idx + colW / 2;
        const bx = cx - barW / 2;
        const isSelected = selectedMonth === m.month;

        let visualEl = '';
        if (m.status === 'unrecorded') {
          visualEl = `
            <line x1="${bx + 4}" y1="${zeroY.toFixed(1)}" x2="${bx + barW - 4}" y2="${zeroY.toFixed(1)}"
              stroke="var(--text-muted)" stroke-width="2" stroke-dasharray="3 3" opacity="0.55" />
          `;
        } else {
          const valY = valueToY(m.monthlySavingsCentavos);
          const rectY = Math.min(valY, zeroY);
          const rectH = Math.max(Math.abs(zeroY - valY), 4);
          const isNeg = m.monthlySavingsCentavos < 0;

          if (m.status === 'complete') {
            const fill = isNeg ? 'var(--negative)' : 'var(--positive)';
            visualEl = `
              <rect x="${bx.toFixed(1)}" y="${rectY.toFixed(1)}" width="${barW.toFixed(1)}" height="${rectH.toFixed(1)}"
                rx="3" fill="${fill}" opacity="${isSelected ? '1' : '0.88'}" />
            `;
          } else {
            // Incomplete / provisional bar: distinct amber hatch fill + dashed stroke
            const stroke = isNeg ? 'var(--negative)' : 'var(--warning)';
            visualEl = `
              <rect x="${bx.toFixed(1)}" y="${rectY.toFixed(1)}" width="${barW.toFixed(1)}" height="${rectH.toFixed(1)}"
                rx="3" fill="url(#${patternId})" stroke="${stroke}" stroke-width="1.5" stroke-dasharray="3 2" opacity="0.92" />
            `;
          }
        }

        const highlightRing = isSelected
          ? `<rect x="${(bx - 3).toFixed(1)}" y="${padTop}" width="${(barW + 6).toFixed(1)}" height="${plotH}" rx="4" fill="var(--accent-soft)" />`
          : '';

        return `
          <g class="svg-bar-group" data-month-idx="${idx}" tabindex="0" role="button"
             aria-label="${escapeHtml(m.monthName)}: ${escapeHtml(m.status)}, savings ${escapeHtml(formatCentavos(m.monthlySavingsCentavos))}">
            ${highlightRing}
            ${visualEl}
            <rect x="${(padLeft + colW * idx).toFixed(1)}" y="${padTop}" width="${colW.toFixed(1)}" height="${plotH + 24}" fill="transparent" />
            <text x="${cx.toFixed(1)}" y="${height - 14}" text-anchor="middle"
              fill="${isSelected ? 'var(--text-primary)' : 'var(--text-muted)'}"
              font-size="11" font-weight="${isSelected ? '600' : '500'}">
              ${MONTH_SHORT[idx]}
            </text>
          </g>
        `;
      })
      .join('');

    let trendPathSvg = '';
    if (showTrendLine) {
      const points = monthSummaries
        .map((m, idx) => {
          if (m.status === 'unrecorded') return null;
          const cx = padLeft + colW * idx + colW / 2;
          const cy = valueToY(m.monthlySavingsCentavos);
          return { x: cx, y: cy, status: m.status };
        })
        .filter(Boolean);

      if (points.length >= 2) {
        const d = points
          .map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
          .join(' ');
        const dots = points
          .map(
            (p) =>
              `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="3.5" fill="var(--bg-surface)" stroke="var(--accent-primary)" stroke-width="2" />`
          )
          .join('');
        trendPathSvg = `
          <path d="${d}" fill="none" stroke="var(--accent-primary)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" opacity="0.92" />
          ${dots}
        `;
      }
    }

    container.innerHTML = `
      <div class="chart-container">
        <svg viewBox="0 0 ${width} ${height}" class="chart-svg" role="img" aria-label="${escapeHtml(chartLabel)}">
          <defs>
            <pattern id="${patternId}" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <rect width="8" height="8" fill="var(--warning-soft)"></rect>
              <line x1="0" y1="0" x2="0" y2="8" stroke="var(--warning)" stroke-width="2.4" opacity="0.7"></line>
            </pattern>
          </defs>
          ${gridSvg}
          ${barsSvg}
          ${trendPathSvg}
        </svg>
        <div class="chart-legend">
          <span class="legend-item"><span class="legend-box" style="background:var(--positive)"></span> Complete (Positive)</span>
          <span class="legend-item"><span class="legend-box" style="background:var(--negative)"></span> Shortfall</span>
          <span class="legend-item"><span class="legend-box legend-box-hatch"></span> Incomplete (Provisional)</span>
          <span class="legend-item"><span class="legend-box" style="border:1px dashed var(--text-muted); background:transparent"></span> Unrecorded</span>
        </div>
        <div class="chart-hover-bar" data-chart-readout>
          <span>Hover or tap any month column to inspect income, expenses, savings, and review status.</span>
        </div>
      </div>
    `;

    const readoutEl = container.querySelector('[data-chart-readout]');
    const groups = container.querySelectorAll('.svg-bar-group');
    const showDetails = (idx) => {
      const m = monthSummaries[idx];
      if (!m || !readoutEl) return;
      if (m.status === 'unrecorded') {
        readoutEl.innerHTML = `<strong>${escapeHtml(m.monthName)} ${m.year}</strong><span>Unrecorded: no income or expense entries yet.</span>`;
        return;
      }
      const statusLabel = m.status === 'complete' ? 'Complete (Finalized)' : 'Incomplete (Provisional)';
      readoutEl.innerHTML = `
        <strong>${escapeHtml(m.monthName)} ${m.year} &middot; ${statusLabel}</strong>
        <span>Income: ${escapeHtml(formatCentavos(m.incomeCentavos))} &middot; Expenses: ${escapeHtml(formatCentavos(m.totalExpensesCentavos))} &middot; Savings: <strong>${escapeHtml(formatCentavos(m.monthlySavingsCentavos))}</strong></span>
      `;
    };

    groups.forEach((g) => {
      const idx = Number(g.getAttribute('data-month-idx'));
      g.addEventListener('mouseenter', () => showDetails(idx));
      g.addEventListener('focus', () => showDetails(idx));
      g.addEventListener('click', () => showDetails(idx));
    });
  }

  /**
   * Renders the Combined Couple Comparison Chart (Ali vs Centein vs Combined across Jan-Dec).
   */
  function renderCombinedComparisonChart(container, combinedSummaries, selectedMonth = null) {
    if (!container) return;

    const width = 760;
    const height = 280;
    const padLeft = 64;
    const padRight = 20;
    const padTop = 24;
    const padBottom = 42;
    const plotW = width - padLeft - padRight;
    const plotH = height - padTop - padBottom;

    const vals = [];
    for (const m of combinedSummaries) {
      if (m.status !== 'unrecorded') {
        vals.push(m.aliSavingsCentavos, m.centeinSavingsCentavos, m.combinedSavingsCentavos);
      }
    }

    let maxVal = Math.max(100000, ...vals, 0);
    let minVal = Math.min(0, ...vals);
    const span = maxVal - minVal || 100000;
    maxVal += Math.round(span * 0.12);
    if (minVal < 0) minVal -= Math.round(span * 0.12);

    const valueToY = (val) => padTop + ((maxVal - val) / (maxVal - minVal)) * plotH;
    const zeroY = valueToY(0);
    const colW = plotW / 12;
    const barW = Math.min(12, colW * 0.22);
    const gap = 3;

    const gridTicks = [maxVal, Math.round((maxVal + minVal) / 2), 0];
    if (minVal < 0) gridTicks.push(minVal);
    const uniqueTicks = Array.from(new Set(gridTicks)).sort((a, b) => b - a);

    const gridSvg = uniqueTicks
      .map((val) => {
        const y = valueToY(val).toFixed(1);
        const isZero = val === 0;
        return `
          <line x1="${padLeft}" y1="${y}" x2="${width - padRight}" y2="${y}"
            stroke="${isZero ? 'var(--border-strong)' : 'var(--divider)'}"
            stroke-width="${isZero ? '1.2' : '1'}"
            stroke-dasharray="${isZero ? 'none' : '4 4'}" />
          <text x="${padLeft - 8}" y="${Number(y) + 4}" text-anchor="end" fill="var(--text-muted)" font-size="10.5" font-weight="500">
            ${escapeHtml(formatCompactPeso(val))}
          </text>
        `;
      })
      .join('');

    const groupsSvg = combinedSummaries
      .map((m, idx) => {
        const cx = padLeft + colW * idx + colW / 2;
        const groupWidth = barW * 3 + gap * 2;
        const startX = cx - groupWidth / 2;
        const isSelected = selectedMonth === m.month;

        const highlight = isSelected
          ? `<rect x="${(padLeft + colW * idx + 2).toFixed(1)}" y="${padTop}" width="${(colW - 4).toFixed(1)}" height="${plotH}" rx="4" fill="var(--accent-soft)" />`
          : '';

        let bars = '';
        if (m.status === 'unrecorded') {
          bars = `
            <line x1="${startX.toFixed(1)}" y1="${zeroY.toFixed(1)}" x2="${(startX + groupWidth).toFixed(1)}" y2="${zeroY.toFixed(1)}"
              stroke="var(--text-muted)" stroke-width="2" stroke-dasharray="3 3" opacity="0.5" />
          `;
        } else {
          const series = [
            { val: m.aliSavingsCentavos, color: 'var(--ali-color)', active: m.ali.hasActivity },
            { val: m.centeinSavingsCentavos, color: 'var(--centein-color)', active: m.centein.hasActivity },
            { val: m.combinedSavingsCentavos, color: 'var(--combined-color)', active: true }
          ];
          const opacity = m.status === 'complete' ? '0.94' : '0.62';

          bars = series
            .map((s, sIdx) => {
              const bx = startX + sIdx * (barW + gap);
              if (!s.active) {
                return `<line x1="${bx.toFixed(1)}" y1="${zeroY.toFixed(1)}" x2="${(bx + barW).toFixed(1)}" y2="${zeroY.toFixed(1)}" stroke="${s.color}" stroke-width="1.5" opacity="0.35" />`;
              }
              const valY = valueToY(s.val);
              const ry = Math.min(valY, zeroY);
              const rh = Math.max(Math.abs(zeroY - valY), 3);
              return `
                <rect x="${bx.toFixed(1)}" y="${ry.toFixed(1)}" width="${barW.toFixed(1)}" height="${rh.toFixed(1)}"
                  rx="2.5" fill="${s.color}" opacity="${opacity}"
                  stroke="${m.status === 'partial' ? 'var(--warning)' : 'none'}" stroke-width="${m.status === 'partial' ? '0.8' : '0'}" />
              `;
            })
            .join('');
        }

        return `
          <g class="svg-combined-group" data-month-idx="${idx}" tabindex="0" role="button"
             aria-label="${escapeHtml(m.monthName)}: Ali ${escapeHtml(formatCentavos(m.aliSavingsCentavos))}, Centein ${escapeHtml(formatCentavos(m.centeinSavingsCentavos))}, Combined ${escapeHtml(formatCentavos(m.combinedSavingsCentavos))}">
            ${highlight}
            ${bars}
            <rect x="${(padLeft + colW * idx).toFixed(1)}" y="${padTop}" width="${colW.toFixed(1)}" height="${plotH + 24}" fill="transparent" />
            <text x="${cx.toFixed(1)}" y="${height - 14}" text-anchor="middle"
              fill="${isSelected ? 'var(--text-primary)' : 'var(--text-muted)'}"
              font-size="11" font-weight="${isSelected ? '600' : '500'}">
              ${MONTH_SHORT[idx]}
            </text>
          </g>
        `;
      })
      .join('');

    container.innerHTML = `
      <div class="chart-container">
        <svg viewBox="0 0 ${width} ${height}" class="chart-svg" role="img" aria-label="Ali, Centein, and Combined monthly savings comparison">
          ${gridSvg}
          ${groupsSvg}
        </svg>
        <div class="chart-legend">
          <span class="legend-item"><span class="legend-box" style="background:var(--ali-color)"></span> Ali's Savings</span>
          <span class="legend-item"><span class="legend-box" style="background:var(--centein-color)"></span> Centein's Savings</span>
          <span class="legend-item"><span class="legend-box" style="background:var(--combined-color)"></span> Combined Savings</span>
          <span class="legend-item"><span class="legend-box" style="background:var(--warning-soft); border:1px solid var(--warning)"></span> Partial / Provisional Month</span>
        </div>
        <div class="chart-hover-bar" data-combined-readout>
          <span>Hover or tap any month to compare Ali, Centein, and Combined savings.</span>
        </div>
      </div>
    `;

    const readoutEl = container.querySelector('[data-combined-readout]');
    const showDetails = (idx) => {
      const m = combinedSummaries[idx];
      if (!m || !readoutEl) return;
      if (m.status === 'unrecorded') {
        readoutEl.innerHTML = `<strong>${escapeHtml(m.monthName)} ${m.year}</strong><span>Unrecorded for both Ali and Centein.</span>`;
        return;
      }
      const badge = m.status === 'complete' ? 'Complete (Both)' : 'Partial / Provisional';
      readoutEl.innerHTML = `
        <strong>${escapeHtml(m.monthName)} ${m.year} &middot; ${badge}</strong>
        <span>Ali: ${escapeHtml(formatCentavos(m.aliSavingsCentavos))} &middot; Centein: ${escapeHtml(formatCentavos(m.centeinSavingsCentavos))} &middot; Combined: <strong>${escapeHtml(formatCentavos(m.combinedSavingsCentavos))}</strong></span>
      `;
    };

    container.querySelectorAll('.svg-combined-group').forEach((g) => {
      const idx = Number(g.getAttribute('data-month-idx'));
      g.addEventListener('mouseenter', () => showDetails(idx));
      g.addEventListener('focus', () => showDetails(idx));
      g.addEventListener('click', () => showDetails(idx));
    });
  }

  root.OurFinances = root.OurFinances || {};
  root.OurFinances.charts = {
    renderCategoryBreakdownChart,
    renderMonthlySavingsChart,
    renderCombinedComparisonChart
  };
})(window);
