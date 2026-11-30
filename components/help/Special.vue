<template>
  <div class="p-5 md:p-8">
    <div class="max-w-2xl mx-auto">
      <HelpSectionHeader icon="mdi:star-outline" :title="$t('help.special.title')" description="prev, sum, sub, and average keywords" />

      <div class="space-y-8">
        <!-- prev -->
        <div class="space-y-3">
          <div class="flex items-center gap-2">
            <span class="px-2 py-0.5 text-xs font-mono font-semibold rounded-md bg-primary-50 dark:bg-primary-900/30 text-primary-700 dark:text-primary-400 border border-primary-200 dark:border-primary-800">prev</span>
            <span class="text-sm text-gray-600 dark:text-gray-400">Reference the previous line's result</span>
          </div>
          <HelpCodeBlock :lines="['20 + 56', 'prev - 5', 'prev - 5%']" />
        </div>

        <!-- sum -->
        <div class="space-y-3">
          <div class="flex items-center gap-2">
            <span class="px-2 py-0.5 text-xs font-mono font-semibold rounded-md bg-primary-50 dark:bg-primary-900/30 text-primary-700 dark:text-primary-400 border border-primary-200 dark:border-primary-800">sum</span>
            <span class="text-sm text-gray-600 dark:text-gray-400">Sum all numeric lines above</span>
          </div>
          <p class="text-xs text-gray-500 dark:text-gray-400">Adds up the lines above, back to the nearest empty line. Currencies are converted to the nearest line's currency and units to its unit; dates, percentages and earlier sums are skipped. Put the cursor on a sum to highlight the lines it used.</p>
          <HelpCodeBlock :lines="['10', '15', '25', 'sum']" />
          <HelpCodeBlock :lines="['Salary: €1457', 'Food: -€200', 'Fuel: -€100', 'sum']" />
          <HelpCodeBlock :lines="['5 km', '500 m', 'sum']" />
          <p class="text-xs text-gray-500 dark:text-gray-400">Only ticked or unticked checklist items:</p>
          <HelpCodeBlock :lines="['- [x] Rent 900 eur', '- [ ] Gas 60 eur', 'sum checked']" />
        </div>

        <!-- sub -->
        <div class="space-y-3">
          <div class="flex items-center gap-2">
            <span class="px-2 py-0.5 text-xs font-mono font-semibold rounded-md bg-primary-50 dark:bg-primary-900/30 text-primary-700 dark:text-primary-400 border border-primary-200 dark:border-primary-800">sub</span>
            <span class="text-sm text-gray-600 dark:text-gray-400">Subtract lines from the first value</span>
          </div>
          <p class="text-xs text-gray-500 dark:text-gray-400">Takes the first line as starting value and subtracts all subsequent lines. No minus signs needed.</p>
          <HelpCodeBlock :lines="['Salary: €1457', 'Food: €200', 'Fuel: €100', 'Remaining: sub']" />
        </div>

        <!-- average -->
        <div class="space-y-3">
          <div class="flex items-center gap-2">
            <span class="px-2 py-0.5 text-xs font-mono font-semibold rounded-md bg-primary-50 dark:bg-primary-900/30 text-primary-700 dark:text-primary-400 border border-primary-200 dark:border-primary-800">average</span>
            <span class="text-xs font-mono text-gray-400 dark:text-gray-500">/ avg</span>
            <span class="text-sm text-gray-600 dark:text-gray-400">Average lines above</span>
          </div>
          <HelpCodeBlock :lines="['10', '20', '30', 'average']" />
        </div>

        <!-- numbers in text -->
        <div class="space-y-3">
          <h4 class="text-sm font-medium text-gray-900 dark:text-gray-200">Numbers in text</h4>
          <p class="text-xs text-gray-500 dark:text-gray-400">A number at the end of a text line counts as an amount. It is shown in grey with a dotted underline, so you can see what counts. Numbers written as codes (007, #4521) don't count; to leave any other number out, put it in quotes.</p>
          <HelpCodeBlock :lines="['Rent 900 eur', 'Food 200 eur', 'Room &quot;101&quot;', 'sum']" />
        </div>
      </div>
    </div>
  </div>
</template>
