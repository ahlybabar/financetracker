(function (root, factory) {
  const constants =
    (root.OurFinances && root.OurFinances.constants) ||
    (typeof require === 'function' ? require('./constants.js') : null);
  const calculations =
    (root.OurFinances && root.OurFinances.calculations) ||
    (typeof require === 'function' ? require('./calculations.js') : null);
  const api = factory(constants, calculations);
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  root.OurFinances = root.OurFinances || {};
  root.OurFinances.insights = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (constants, calculations) {
  'use strict';

  const { MONTH_NAMES } = constants;
  const { formatCentavos, computeCategoryBreakdown } = calculations;

  /**
   * Computes a transparent monthly financial health indicator.
   */
  function computeMonthlyHealth(monthSummary) {
    if (!monthSummary.hasActivity) {
      return {
        level: 'neutral',
        badgeClass: 'badge-unrecorded',
        label: 'No Records Yet',
        criteria: 'Record monthly income and expenses to evaluate this period.',
        disclaimer: 'Informational indicator based on your recorded entries, not financial advice.'
      };
    }

    if (monthSummary.incomeCentavos === 0 && monthSummary.totalExpensesCentavos > 0) {
      return {
        level: 'negative',
        badgeClass: 'badge-negative',
        label: 'Overspending',
        criteria: 'Expenses recorded while monthly income is ₱0.00 or unrecorded.',
        disclaimer: 'Informational indicator based on your recorded entries, not financial advice.'
      };
    }

    if (monthSummary.incomeCentavos === 0) {
      return {
        level: 'info',
        badgeClass: 'badge-accent',
        label: 'Awaiting Expenses',
        criteria: 'Income is ₱0.00 with no expenses recorded yet.',
        disclaimer: 'Informational indicator based on your recorded entries, not financial advice.'
      };
    }

    if (monthSummary.totalExpensesCentavos > monthSummary.incomeCentavos) {
      return {
        level: 'negative',
        badgeClass: 'badge-negative',
        label: 'Overspending',
        criteria: 'Total expenses exceed recorded monthly income.',
        disclaimer: 'Informational indicator based on your recorded entries, not financial advice.'
      };
    }

    const spent = monthSummary.spentPercent;
    const rate = monthSummary.savingsRate;

    if (spent >= 80) {
      return {
        level: 'warning',
        badgeClass: 'badge-incomplete',
        label: 'Needs Attention',
        criteria: 'Expenses reached 80% or more of recorded monthly income.',
        disclaimer: 'Informational indicator based on your recorded entries, not financial advice.'
      };
    }

    if (rate >= 35) {
      return {
        level: 'positive',
        badgeClass: 'badge-complete',
        label: 'Excellent',
        criteria: 'Retaining 35% or more of recorded income as monthly savings.',
        disclaimer: 'Informational indicator based on your recorded entries, not financial advice.'
      };
    }

    return {
      level: 'positive',
      badgeClass: 'badge-complete',
      label: 'Good',
      criteria: 'Expenses are under 80% of income with at least 20% retained as savings.',
      disclaimer: 'Informational indicator based on your recorded entries, not financial advice.'
    };
  }

  /**
   * Generates factual financial insights grounded strictly in stored IndexedDB records.
   */
  function generateMonthlyInsights({
    currentSummary,
    yearSummaries,
    allYearAggregate,
    categoriesMap,
    allExpenses,
    userId
  }) {
    const insights = [];
    const breakdown = computeCategoryBreakdown(currentSummary.expenses, categoriesMap);

    if (!currentSummary.hasActivity) {
      insights.push({
        tone: 'info',
        title: 'More records needed for this month',
        detail: `No income or expenses are recorded for ${currentSummary.monthName} ${currentSummary.year}. Add entries to generate data-backed insights.`
      });
      return insights;
    }

    if (!currentSummary.isComplete) {
      insights.push({
        tone: 'warning',
        title: 'Provisional month in progress',
        detail: `${currentSummary.monthName} ${currentSummary.year} is currently marked Incomplete. Insights below reflect entries recorded so far.`
      });
    }

    // Overspending or 80%+ alert
    if (currentSummary.isShortfall) {
      insights.push({
        tone: 'negative',
        title: 'Overspending shortfall detected',
        detail: `Expenses (${formatCentavos(currentSummary.totalExpensesCentavos)}) exceed recorded income (${formatCentavos(currentSummary.incomeCentavos)}) by ${formatCentavos(Math.abs(currentSummary.monthlySavingsCentavos))}.`
      });
    } else if (currentSummary.spentPercent !== null && currentSummary.spentPercent >= 80) {
      insights.push({
        tone: 'warning',
        title: 'Approaching monthly income limit',
        detail: `You have spent ${currentSummary.spentPercent.toFixed(1)}% of recorded income this month (${formatCentavos(currentSummary.remainingBalanceCentavos)} remaining).`
      });
    }

    // Savings rate summary
    if (currentSummary.savingsRate !== null) {
      insights.push({
        tone: currentSummary.savingsRate >= 20 ? 'positive' : 'info',
        title: `Savings rate: ${currentSummary.savingsRate.toFixed(1)}%`,
        detail: `Retained ${formatCentavos(currentSummary.monthlySavingsCentavos)} out of ${formatCentavos(currentSummary.incomeCentavos)} recorded income.`
      });
    }

    // Top expense category
    if (breakdown.categories.length > 0 && breakdown.totalExpensesCentavos > 0) {
      const top = breakdown.categories[0];
      insights.push({
        tone: 'info',
        title: `Top category: ${top.name}`,
        detail: `${top.name} accounts for ${top.percentage.toFixed(1)}% of ${currentSummary.monthName} expenses (${formatCentavos(top.totalCentavos)} across ${top.count} transaction${top.count === 1 ? '' : 's'}).`
      });
    }

    // Find most recent prior COMPLETE month in the same year for honest comparisons
    const priorComplete = [...(yearSummaries || [])]
      .filter((m) => m.month < currentSummary.month && m.status === 'complete')
      .sort((a, b) => b.month - a.month)[0];

    if (priorComplete && currentSummary.isComplete) {
      const spendDiff = currentSummary.totalExpensesCentavos - priorComplete.totalExpensesCentavos;
      if (spendDiff < 0) {
        insights.push({
          tone: 'positive',
          title: `Lower spending than ${priorComplete.monthName}`,
          detail: `Total expenses are ${formatCentavos(Math.abs(spendDiff))} lower than in ${priorComplete.monthName} (${formatCentavos(priorComplete.totalExpensesCentavos)}).`
        });
      } else if (spendDiff > 0) {
        insights.push({
          tone: 'info',
          title: `Higher spending than ${priorComplete.monthName}`,
          detail: `Total expenses are ${formatCentavos(spendDiff)} higher than in ${priorComplete.monthName} (${formatCentavos(priorComplete.totalExpensesCentavos)}).`
        });
      }

      if (currentSummary.savingsRate !== null && priorComplete.savingsRate !== null) {
        const rateDiff = currentSummary.savingsRate - priorComplete.savingsRate;
        if (rateDiff > 0.5) {
          insights.push({
            tone: 'positive',
            title: `Savings rate improved vs ${priorComplete.monthName}`,
            detail: `Your savings rate rose by ${rateDiff.toFixed(1)} percentage points compared with ${priorComplete.monthName} (${priorComplete.savingsRate.toFixed(1)}%).`
          });
        }
      }

      // Compare top category against prior complete month
      if (breakdown.categories.length > 0) {
        const top = breakdown.categories[0];
        const priorCatTotal = (allExpenses || [])
          .filter(
            (e) =>
              e.userId === userId &&
              e.categoryId === top.categoryId &&
              e.expenseDate.startsWith(`${priorComplete.year}-${String(priorComplete.month).padStart(2, '0')}-`)
          )
          .reduce((s, e) => s + e.amountCentavos, 0);

        if (priorCatTotal > 0) {
          const pctChange = ((top.totalCentavos - priorCatTotal) / priorCatTotal) * 100;
          if (Math.abs(pctChange) >= 1) {
            const direction = pctChange > 0 ? 'increased' : 'decreased';
            insights.push({
              tone: pctChange > 15 ? 'warning' : 'info',
              title: `${top.name} ${direction} vs ${priorComplete.monthName}`,
              detail: `${top.name} ${direction} by ${Math.abs(pctChange).toFixed(1)}% compared with ${priorComplete.monthName} (${formatCentavos(priorCatTotal)}).`
            });
          }
        }
      }
    }

    // Projection based purely on complete months in the selected year
    if (allYearAggregate && allYearAggregate.completeCount > 0) {
      const avg = allYearAggregate.averageMonthlySavingsCentavos;
      const lastCompleteMonth = Math.max(...allYearAggregate.completeMonths.map((m) => m.month));
      const remainingMonths = 12 - lastCompleteMonth;
      if (remainingMonths > 0 && avg !== null) {
        const projectedEndOfYear = allYearAggregate.completeSavingsCentavos + avg * remainingMonths;
        insights.push({
          tone: projectedEndOfYear >= 0 ? 'info' : 'warning',
          title: `${currentSummary.year} savings projection`,
          detail: `Based on ${allYearAggregate.completeCount} complete month${allYearAggregate.completeCount === 1 ? '' : 's'} averaging ${formatCentavos(avg)}/month, saving at this pace for the remaining ${remainingMonths} month${remainingMonths === 1 ? '' : 's'} would total ${formatCentavos(projectedEndOfYear)}.`
        });
      }
    } else {
      insights.push({
        tone: 'info',
        title: 'Mark reviewed months complete for trend insights',
        detail: `No complete months are finalized in ${currentSummary.year} yet. Once months are marked Complete, period-over-period comparisons and annual projections appear here.`
      });
    }

    return insights;
  }

  return {
    computeMonthlyHealth,
    generateMonthlyInsights
  };
});
