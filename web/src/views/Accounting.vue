<template>
  <div class="page-container">
    <div class="page-title">
      <h2>家庭记账</h2>
    </div>

    <el-tabs v-model="activeTab" class="module-tabs" @tab-change="onTabChange">
      <!-- 收支账本 -->
      <el-tab-pane label="收支账本" name="book">
    <div class="page-header">
      <div class="header-left">
        <el-select v-model="year" class="scope-select" @change="onScopeChange">
          <el-option v-for="y in yearOptions" :key="y" :label="`${y}年`" :value="y" />
        </el-select>
        <el-select v-model="month" class="scope-select" @change="onScopeChange">
          <el-option label="全年" value="all" />
          <el-option v-for="m in 12" :key="m" :label="`${m}月`" :value="String(m)" />
        </el-select>
        <span class="scope-hint">{{ scopeText }}</span>
      </div>
      <div class="header-right">
        <el-button :loading="exporting" @click="handleExport"><el-icon><Download /></el-icon> 导出</el-button>
        <el-button type="primary" @click="openDialog()"><el-icon><Plus /></el-icon> 记一笔</el-button>
      </div>
    </div>

    <!-- 汇总卡 -->
    <el-row :gutter="16" class="stat-row">
      <el-col :xs="12" :md="6">
        <div class="summary-card income">
          <span class="label">{{ periodLabel }}收入</span>
          <span class="amount">¥{{ money(summary.income) }}</span>
          <span class="delta">{{ deltaText(summary.income, prev.income) }}</span>
        </div>
      </el-col>
      <el-col :xs="12" :md="6">
        <div class="summary-card expense">
          <span class="label">{{ periodLabel }}支出</span>
          <span class="amount">¥{{ money(summary.expense) }}</span>
          <span class="delta">{{ deltaText(summary.expense, prev.expense) }}</span>
        </div>
      </el-col>
      <el-col :xs="12" :md="6">
        <div class="summary-card balance">
          <span class="label">{{ periodLabel }}结余</span>
          <span class="amount">¥{{ money(summary.balance) }}</span>
          <span class="delta">共 {{ summary.count || 0 }} 笔</span>
        </div>
      </el-col>
      <el-col :xs="12" :md="6">
        <div class="summary-card total">
          <span class="label">{{ year }}年累计结余</span>
          <span class="amount">¥{{ money(yearSummary.balance) }}</span>
          <span class="delta">历史累计 ¥{{ money(allSummary.balance) }}</span>
        </div>
      </el-col>
    </el-row>

    <!-- 图表 -->
    <el-row :gutter="16" class="chart-row">
      <el-col :xs="24" :lg="14">
        <div class="card-box">
          <div class="card-header">
            <h3>{{ year }}年 月度收支</h3>
            <span class="tip">点击柱子可切换到该月</span>
          </div>
          <div v-if="hasData" ref="monthRef" class="chart chart-main" />
          <el-empty v-else description="该年份暂无记录" :image-size="80" />
        </div>
      </el-col>
      <el-col :xs="24" :lg="10">
        <div class="card-box">
          <div class="card-header">
            <h3>{{ month === 'all' ? '年度对比' : `${Number(month)}月 每日走势` }}</h3>
            <span class="tip">{{ month === 'all' ? '点击柱子切换年份' : '按日期统计' }}</span>
          </div>
          <div v-if="hasData" ref="sideRef" class="chart chart-main" />
          <el-empty v-else description="暂无数据" :image-size="80" />
        </div>
      </el-col>
    </el-row>

    <el-row :gutter="16" class="chart-row">
      <el-col :xs="24" :md="12">
        <div class="card-box">
          <div class="card-header"><h3>支出分类占比</h3></div>
          <div v-if="expenseCategories.length" ref="pieExpenseRef" class="chart chart-pie" />
          <el-empty v-else description="本期暂无支出" :image-size="80" />
        </div>
      </el-col>
      <el-col :xs="24" :md="12">
        <div class="card-box">
          <div class="card-header"><h3>收入分类占比</h3></div>
          <div v-if="incomeCategories.length" ref="pieIncomeRef" class="chart chart-pie" />
          <el-empty v-else description="本期暂无收入" :image-size="80" />
        </div>
      </el-col>
    </el-row>

    <!-- 分类排行 -->
    <div class="card-box">
      <div class="card-header">
        <h3>{{ scopeText }} 分类明细</h3>
      </div>
      <el-table v-if="categories.length" :data="categories" size="small" stripe>
        <el-table-column label="类型" width="90">
          <template #default="{ row }">
            <el-tag :type="row.type === 1 ? 'success' : 'danger'" size="small">{{ row.type === 1 ? '收入' : '支出' }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="category" label="分类" min-width="120" />
        <el-table-column label="金额" width="140">
          <template #default="{ row }">
            <span :style="{ color: row.type === 1 ? 'var(--success)' : 'var(--danger)' }">¥{{ money(row.total) }}</span>
          </template>
        </el-table-column>
        <el-table-column prop="count" label="笔数" width="80" />
        <el-table-column :label="ratioLabel" min-width="200">
          <template #default="{ row }">
            <div class="ratio-cell">
              <el-progress
                :percentage="ratioOf(row)"
                :stroke-width="12"
                :color="row.type === 1 ? 'var(--success)' : 'var(--danger)'"
                :format="() => ratioOf(row) + '%'"
              />
            </div>
          </template>
        </el-table-column>
      </el-table>
      <el-empty v-else description="暂无记录" :image-size="80" />

      <div v-if="recorders.length" class="recorder-row">
        <span class="recorder-title">记录人</span>
        <div class="recorder-chips">
          <div v-for="r in recorders" :key="r.id" class="recorder-chip">
            <span class="name">{{ r.name }}</span>
            <span class="num income">收 ¥{{ money(r.income) }}</span>
            <span class="num expense">支 ¥{{ money(r.expense) }}</span>
            <span class="num">{{ r.count }} 笔</span>
          </div>
        </div>
      </div>
    </div>

    <!-- 明细 -->
    <div class="card-box">
      <div class="card-header">
        <h3>收支记录</h3>
        <div class="filters">
          <el-select v-model="filterType" placeholder="全部类型" clearable class="filter-item" @change="onFilterChange">
            <el-option label="收入" :value="1" /><el-option label="支出" :value="2" />
          </el-select>
          <el-select v-model="filterCategory" placeholder="全部分类" clearable filterable class="filter-item" @change="onFilterChange">
            <el-option v-for="c in allCategoryNames" :key="c" :label="c" :value="c" />
          </el-select>
          <el-select v-model="filterRecorder" placeholder="全部记录人" clearable class="filter-item" @change="onFilterChange">
            <el-option v-for="r in recorders" :key="r.id" :label="r.name" :value="r.id" />
          </el-select>
        </div>
      </div>

      <el-table :data="list" stripe v-loading="loading">
        <el-table-column label="类型" width="80">
          <template #default="{ row }"><el-tag :type="row.type === 1 ? 'success' : 'danger'" size="small">{{ row.type === 1 ? '收入' : '支出' }}</el-tag></template>
        </el-table-column>
        <el-table-column prop="category" label="分类" width="120" />
        <el-table-column prop="amount" label="金额" width="130">
          <template #default="{ row }"><span :style="{ color: row.type === 1 ? 'var(--success)' : 'var(--danger)', fontWeight: 600 }">{{ row.type === 1 ? '+' : '-' }}¥{{ money(row.amount) }}</span></template>
        </el-table-column>
        <el-table-column prop="remark" label="备注" min-width="150" show-overflow-tooltip />
        <el-table-column prop="record_date" label="日期" width="120" />
        <el-table-column prop="recorder_name" label="记录人" width="100" />
        <el-table-column label="操作" width="120" fixed="right">
          <template #default="{ row }">
            <el-button text @click="openDialog(row)">编辑</el-button>
            <el-button text type="danger" @click="handleDelete(row)">删除</el-button>
          </template>
        </el-table-column>
      </el-table>
      <el-empty v-if="!loading && list.length === 0" description="暂无记录" />
      <div class="pagination" v-if="total > 0">
        <el-pagination v-model:current-page="page" :page-size="pageSize" :total="total" layout="total, prev, pager, next" @current-change="loadList" />
      </div>
    </div>

    <el-dialog v-model="showDialog" :title="editId ? '编辑记录' : '记一笔'" width="450">
      <el-form ref="formRef" :model="form" :rules="rules" label-width="80px">
        <el-form-item label="类型" prop="type">
          <el-radio-group v-model="form.type"><el-radio :value="1">收入</el-radio><el-radio :value="2">支出</el-radio></el-radio-group>
        </el-form-item>
        <el-form-item label="分类" prop="category">
          <el-select v-model="form.category" filterable allow-create placeholder="选择或输入分类" style="width: 100%">
            <el-option v-for="c in presetCategories" :key="c" :label="c" :value="c" />
          </el-select>
        </el-form-item>
        <el-form-item label="金额" prop="amount"><el-input-number v-model="form.amount" :min="0" :precision="2" style="width: 100%" /></el-form-item>
        <el-form-item label="备注"><el-input v-model="form.remark" /></el-form-item>
        <el-form-item label="日期" prop="record_date"><el-date-picker v-model="form.record_date" type="date" style="width: 100%" value-format="YYYY-MM-DD" /></el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="showDialog = false">取消</el-button>
        <el-button type="primary" @click="handleSubmit">{{ editId ? '保存' : '记录' }}</el-button>
      </template>
    </el-dialog>
      </el-tab-pane>

      <!-- 个人经济分配：常驻挂载，切回时草稿还在，不用重复拉数据 -->
      <el-tab-pane label="个人经济分配" name="plan">
        <BudgetPlanner />
      </el-tab-pane>
    </el-tabs>
  </div>
</template>

<script setup>
import { ref, reactive, computed, onMounted, onBeforeUnmount, nextTick, watch } from 'vue'
import { useRealtime } from '@/composables/useRealtime'
import { accounting } from '@/api'
import { ElMessage, ElMessageBox } from 'element-plus'
import dayjs from 'dayjs'
import BudgetPlanner from '@/components/BudgetPlanner.vue'
import * as echarts from 'echarts/core'
import { BarChart, LineChart, PieChart } from 'echarts/charts'
import { GridComponent, TooltipComponent, LegendComponent, GraphicComponent } from 'echarts/components'
import { CanvasRenderer } from 'echarts/renderers'

echarts.use([BarChart, LineChart, PieChart, GridComponent, TooltipComponent, LegendComponent, GraphicComponent, CanvasRenderer])

const { onEvent } = useRealtime()

// 图表配色统一从全局设计 Token 实时读取（getComputedStyle），深浅色模式自动跟随
const cssVar = (name, fallback) =>
  (getComputedStyle(document.documentElement).getPropertyValue(name) || '').trim() || fallback
/** hex → rgba（Token 值为 hex，这里补透明度做柔和版） */
const withAlpha = (hex, a) => {
  const m = String(hex).replace('#', '')
  const full = m.length === 3 ? m.split('').map((c) => c + c).join('') : m.slice(0, 6)
  const n = parseInt(full, 16)
  if (Number.isNaN(n)) return hex
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`
}
const chartTheme = () => {
  const income = cssVar('--success', '#5A8A57')
  const expense = cssVar('--danger', '#BC4B3C')
  const balance = cssVar('--primary', '#2F6D7A')
  return {
    income, expense, balance,
    incomeSoft: withAlpha(income, 0.65),
    expenseSoft: withAlpha(expense, 0.65),
    axisLine: cssVar('--border-strong', '#D2CDC2'),
    axisLabel: cssVar('--text-3', '#8E949B'),
    splitLine: cssVar('--border', '#E4E0D8')
  }
}

/** 提示框同样跟随主题：深色下不能再用 ECharts 默认的白底深灰字 */
const tooltipTheme = () => ({
  backgroundColor: cssVar('--bg-elevated', '#FDFCF9'),
  borderColor: cssVar('--border', '#E4E0D8'),
  borderWidth: 1,
  padding: [8, 12],
  textStyle: { color: cssVar('--text-1', '#23262B'), fontSize: 12 },
  extraCssText: 'box-shadow: var(--shadow-2); border-radius: var(--radius-sm);'
})

const activeTab = ref('book')
/** 从「个人经济分配」切回来时容器刚从 display:none 恢复，图表要重新量尺寸 */
const onTabChange = (name) => {
  if (name === 'book') nextTick(() => onResize())
}

const now = dayjs()
const year = ref(String(now.year()))
const month = ref(String(now.month() + 1))
const yearOptions = ref([String(now.year())])

const stats = ref(null)
const list = ref([])
const loading = ref(false)
const exporting = ref(false)
const page = ref(1)
const pageSize = ref(15)
const total = ref(0)
const filterType = ref('')
const filterCategory = ref('')
const filterRecorder = ref('')

const showDialog = ref(false)
const editId = ref(null)
const formRef = ref()
const form = reactive({ type: 2, category: '', amount: 0, remark: '', record_date: now.format('YYYY-MM-DD') })
const rules = { type: [{ required: true, message: '请选择类型', trigger: 'change' }], category: [{ required: true, message: '请输入分类', trigger: 'blur' }], amount: [{ required: true, message: '请输入金额', trigger: 'blur' }], record_date: [{ required: true, message: '请选择日期', trigger: 'change' }] }

const presetCategories = ['工资', '奖金', '理财', '日常开销', '食品', '购物', '水电', '教育', '医疗', '娱乐', '交通', '人情', '其他']

// 图表实例与容器
const monthRef = ref()
const sideRef = ref()
const pieExpenseRef = ref()
const pieIncomeRef = ref()
let monthChart = null
let sideChart = null
let pieExpenseChart = null
let pieIncomeChart = null

const emptySum = { income: 0, expense: 0, balance: 0, count: 0 }
const summary = computed(() => stats.value?.summary || emptySum)
const prev = computed(() => stats.value?.prev || emptySum)
const yearSummary = computed(() => stats.value?.yearSummary || emptySum)
const allSummary = computed(() => stats.value?.allSummary || emptySum)
const months = computed(() => stats.value?.months || [])
const years = computed(() => stats.value?.years || [])
const daily = computed(() => stats.value?.daily || [])
const categories = computed(() => stats.value?.categories || [])
const recorders = computed(() => stats.value?.recorders || [])

const hasData = computed(() => (summary.value.count || 0) > 0)
const expenseCategories = computed(() => categories.value.filter((c) => c.type === 2))
const incomeCategories = computed(() => categories.value.filter((c) => c.type === 1))
const allCategoryNames = computed(() => [...new Set(categories.value.map((c) => c.category))])

const scopeText = computed(() => (month.value === 'all' ? `${year.value}年 全年` : `${year.value}年${Number(month.value)}月`))
const periodLabel = computed(() => (month.value === 'all' ? '全年' : '本月'))
// 表头用属性绑定，属性里写 {{ }} 不会被编译，只会原样显示
const ratioLabel = computed(() => `${periodLabel.value}同类占比`)

const money = (v) => Number(v || 0).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const shortNum = (v) => (Math.abs(v) >= 10000 ? `${(v / 10000).toFixed(1)}万` : String(Math.round(v)))

/** 环比文案：上期为 0 时给不出百分比 */
const deltaText = (cur, prevVal) => {
  const label = prev.value.label || '较上期'
  if (!prevVal) return `${label} —`
  const rate = ((Number(cur || 0) - Number(prevVal)) / Number(prevVal)) * 100
  const sign = rate >= 0 ? '↑' : '↓'
  return `${label} ${sign}${Math.abs(rate).toFixed(1)}%`
}

/** 分类占同类型总额的比重 */
const ratioOf = (row) => {
  const sameType = categories.value.filter((c) => c.type === row.type)
  const sum = sameType.reduce((acc, c) => acc + Number(c.total || 0), 0)
  if (!sum) return 0
  return Math.round((Number(row.total || 0) / sum) * 100)
}

/**
 * 复用图表实例；容器被 v-if 重建后（有数据↔无数据切换）旧实例会脱离 DOM，
 * 必须重新 init，否则 setOption 作用在看不见的旧节点上
 */
const ensureChart = (el, cache) => {
  if (cache && !cache.isDisposed() && cache.getDom() === el) return cache
  if (cache && !cache.isDisposed()) cache.dispose()
  return echarts.init(el)
}

const baseGrid = { left: 8, right: 12, top: 44, bottom: 8, containLabel: true }
const axisStyle = () => {
  const c = chartTheme()
  return {
    axisLine: { lineStyle: { color: c.axisLine } },
    axisLabel: { color: c.axisLabel, fontSize: 11 },
    splitLine: { lineStyle: { color: c.splitLine } }
  }
}

/** 月度收支柱状 + 结余折线；选中月高亮，点击切换 */
const renderMonthChart = () => {
  if (!monthRef.value) return
  const c = chartTheme()
  monthChart = ensureChart(monthRef.value, monthChart)
  const data = months.value
  const cur = month.value === 'all' ? '' : String(month.value).padStart(2, '0')
  monthChart.setOption({
    tooltip: {
      ...tooltipTheme(),
      trigger: 'axis',
      formatter: (ps) => {
        const p = ps[0].dataIndex
        const m = data[p] || {}
        return `${year.value}年${Number(m.month)}月<br/>收入 ¥${money(m.income)}<br/>支出 ¥${money(m.expense)}<br/>结余 ¥${money(m.balance)}`
      }
    },
    legend: { data: ['收入', '支出', '结余'], top: 4, itemHeight: 8, itemWidth: 14, textStyle: { fontSize: 12, color: cssVar('--text-2', '#565D64') } },
    grid: baseGrid,
    xAxis: { type: 'category', data: data.map((d) => d.label), ...axisStyle(), splitLine: { show: false } },
    yAxis: { type: 'value', ...axisStyle(), axisLabel: { ...axisStyle().axisLabel, formatter: shortNum } },
    series: [
      {
        name: '收入', type: 'bar', barMaxWidth: 18, data: data.map((d) => d.income),
        itemStyle: {
          color: (p) => (data[p.dataIndex]?.month === cur ? c.income : c.incomeSoft),
          borderRadius: [3, 3, 0, 0]
        }
      },
      {
        name: '支出', type: 'bar', barMaxWidth: 18, data: data.map((d) => d.expense),
        itemStyle: {
          color: (p) => (data[p.dataIndex]?.month === cur ? c.expense : c.expenseSoft),
          borderRadius: [3, 3, 0, 0]
        }
      },
      {
        name: '结余', type: 'line', smooth: true, symbolSize: 5, data: data.map((d) => d.balance),
        lineStyle: { color: c.balance, width: 2 }, itemStyle: { color: c.balance }
      }
    ]
  }, true)
  monthChart.off('click')
  monthChart.on('click', (params) => {
    const target = data[params.dataIndex]
    if (target) switchMonth(target.month)
  })
}

/** 全年视角 → 年度对比；月度视角 → 每日走势 */
const renderSideChart = () => {
  if (!sideRef.value) return
  const c = chartTheme()
  sideChart = ensureChart(sideRef.value, sideChart)
  if (month.value === 'all') {
    const data = [...years.value].reverse()
    sideChart.setOption({
      tooltip: {
        ...tooltipTheme(),
        trigger: 'axis',
        formatter: (ps) => {
          const y = data[ps[0].dataIndex] || {}
          return `${y.year}年<br/>收入 ¥${money(y.income)}<br/>支出 ¥${money(y.expense)}<br/>结余 ¥${money(y.balance)}`
        }
      },
      legend: { data: ['收入', '支出', '结余'], top: 4, itemHeight: 8, itemWidth: 14, textStyle: { fontSize: 12, color: cssVar('--text-2', '#565D64') } },
      grid: baseGrid,
      xAxis: { type: 'category', data: data.map((d) => `${d.year}年`), ...axisStyle(), splitLine: { show: false } },
      yAxis: { type: 'value', ...axisStyle(), axisLabel: { ...axisStyle().axisLabel, formatter: shortNum } },
      series: [
        {
          name: '收入', type: 'bar', barMaxWidth: 22, data: data.map((d) => d.income),
          itemStyle: { color: (p) => (data[p.dataIndex]?.year === year.value ? c.income : c.incomeSoft), borderRadius: [3, 3, 0, 0] }
        },
        {
          name: '支出', type: 'bar', barMaxWidth: 22, data: data.map((d) => d.expense),
          itemStyle: { color: (p) => (data[p.dataIndex]?.year === year.value ? c.expense : c.expenseSoft), borderRadius: [3, 3, 0, 0] }
        },
        {
          name: '结余', type: 'line', smooth: true, symbolSize: 5, data: data.map((d) => d.balance),
          lineStyle: { color: c.balance, width: 2 }, itemStyle: { color: c.balance }
        }
      ]
    }, true)
    sideChart.off('click')
    sideChart.on('click', (params) => {
      const target = data[params.dataIndex]
      if (target) switchYear(target.year)
    })
  } else {
    const data = daily.value
    sideChart.setOption({
      tooltip: {
        ...tooltipTheme(),
        trigger: 'axis',
        formatter: (ps) => {
          const d = data[ps[0].dataIndex] || {}
          return `${d.day}<br/>收入 ¥${money(d.income)}<br/>支出 ¥${money(d.expense)}`
        }
      },
      legend: { data: ['收入', '支出'], top: 4, itemHeight: 8, itemWidth: 14, textStyle: { fontSize: 12, color: cssVar('--text-2', '#565D64') } },
      grid: baseGrid,
      xAxis: { type: 'category', data: data.map((d) => dayjs(d.day).format('D')), ...axisStyle(), splitLine: { show: false }, axisLabel: { ...axisStyle().axisLabel, formatter: (v) => `${v}日` } },
      yAxis: { type: 'value', ...axisStyle(), axisLabel: { ...axisStyle().axisLabel, formatter: shortNum } },
      series: [
        { name: '收入', type: 'bar', barMaxWidth: 12, data: data.map((d) => d.income), itemStyle: { color: c.incomeSoft, borderRadius: [3, 3, 0, 0] } },
        { name: '支出', type: 'bar', barMaxWidth: 12, data: data.map((d) => d.expense), itemStyle: { color: c.expenseSoft, borderRadius: [3, 3, 0, 0] } }
      ]
    }, true)
    sideChart.off('click')
  }
}

const piePalette = () => {
  const t = chartTheme()
  return [
    t.expense, cssVar('--accent-warm', '#C47E4C'), t.balance, cssVar('--info', '#5B7C99'),
    t.income, withAlpha(t.balance, 0.55), withAlpha(t.expense, 0.5),
    withAlpha(cssVar('--accent-warm', '#C47E4C'), 0.55), withAlpha(t.income, 0.5), withAlpha(cssVar('--info', '#5B7C99'), 0.5)
  ]
}

const renderPie = (elRef, cache, data, title) => {
  if (!elRef.value) return cache
  const pal = piePalette()
  const chart = ensureChart(elRef.value, cache)
  const totalVal = data.reduce((acc, d) => acc + Number(d.total || 0), 0)
  const amountMap = {}
  data.forEach((d) => { amountMap[d.category] = Number(d.total || 0) })
  chart.setOption({
    tooltip: {
      ...tooltipTheme(),
      trigger: 'item',
      formatter: (p) => `${p.name}<br/>¥${money(p.value)}（${p.percent}%）`
    },
    legend: {
      type: 'scroll', orient: 'vertical', right: 4, top: 'middle',
      itemHeight: 8, itemWidth: 12, textStyle: { fontSize: 12, color: cssVar('--text-2', '#565D64') },
      // 图例直接带金额，比只写分类名有用
      formatter: (name) => `${name}  ¥${shortNum(amountMap[name] || 0)}`
    },
    series: [
      {
        name: title, type: 'pie', radius: ['42%', '68%'], center: ['36%', '52%'],
        avoidLabelOverlap: true,
        itemStyle: { borderColor: cssVar('--bg-elevated', '#FDFCF9'), borderWidth: 2 },
        // 外置标签会被右侧图例挡住，改成扇区内百分比（太小的不显示，避免挤）
        label: {
          show: true, position: 'inside', fontSize: 11, color: '#fff',
          formatter: (p) => (p.percent >= 6 ? `${p.percent}%` : '')
        },
        labelLine: { show: false },
        data: data.map((d, i) => ({
          name: d.category,
          value: Number(d.total || 0),
            itemStyle: { color: pal[i % pal.length] }
        }))
      }
    ],
    graphic: totalVal
      ? [{
        type: 'text', left: '36%', top: '41%', style: {
          text: `合计\n¥${money(totalVal)}`, textAlign: 'center', fill: cssVar('--text-1', '#23262B'), fontSize: 13, lineHeight: 20, fontWeight: 600
        }
      }]
      : []
  }, true)
  return chart
}

const renderCharts = () => {
  nextTick(() => {
    renderMonthChart()
    renderSideChart()
    pieExpenseChart = renderPie(pieExpenseRef, pieExpenseChart, expenseCategories.value, '支出')
    pieIncomeChart = renderPie(pieIncomeRef, pieIncomeChart, incomeCategories.value, '收入')
  })
}

const onResize = () => {
  monthChart?.resize()
  sideChart?.resize()
  pieExpenseChart?.resize()
  pieIncomeChart?.resize()
}

const loadStats = async () => {
  try {
    const res = await accounting.stats({ year: year.value, month: month.value })
    stats.value = res.data
    // 年份下拉 = 有记录的年份 ∪ 当前选中年
    const set = new Set([...(years.value.map((y) => y.year)), year.value, String(now.year())])
    yearOptions.value = [...set].sort((a, b) => Number(b) - Number(a))
  } catch (e) {
    stats.value = null
  }
  renderCharts()
}

const loadList = async () => {
  loading.value = true
  try {
    const res = await accounting.list({
      page: page.value,
      pageSize: pageSize.value,
      year: year.value,
      month: month.value,
      type: filterType.value,
      category: filterCategory.value,
      recorderId: filterRecorder.value
    })
    list.value = res.data.list
    total.value = res.data.total
  } catch (e) {
    list.value = []
    total.value = 0
  } finally {
    loading.value = false
  }
}

const onScopeChange = () => { page.value = 1; loadStats(); loadList() }
const onFilterChange = () => { page.value = 1; loadList() }
const switchMonth = (m) => { month.value = String(Number(m)); onScopeChange() }
const switchYear = (y) => { year.value = String(y); onScopeChange() }

const handleExport = async () => {
  exporting.value = true
  try {
    const blob = await accounting.exportCsv({
      year: year.value,
      month: month.value,
      type: filterType.value,
      category: filterCategory.value,
      recorderId: filterRecorder.value
    })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `${year.value}${month.value === 'all' ? '' : String(month.value).padStart(2, '0')}-记账明细.csv`
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    URL.revokeObjectURL(url)
    ElMessage.success('已导出')
  } catch (e) {
    ElMessage.error('导出失败')
  } finally {
    exporting.value = false
  }
}

const openDialog = (row) => {
  if (row) {
    editId.value = row.id
    Object.assign(form, { type: row.type, category: row.category, amount: Number(row.amount), remark: row.remark || '', record_date: row.record_date })
  } else {
    editId.value = null
    Object.assign(form, { type: 2, category: '', amount: 0, remark: '', record_date: dayjs().format('YYYY-MM-DD') })
  }
  showDialog.value = true
}

const handleSubmit = async () => {
  await formRef.value.validate()
  if (editId.value) {
    await accounting.update(editId.value, form)
    ElMessage.success('修改成功')
  } else {
    await accounting.create(form)
    ElMessage.success('记录成功')
    // 记完跳转去看得到：把范围切到这笔记录所在年月
    const d = dayjs(form.record_date)
    year.value = String(d.year())
    month.value = String(d.month() + 1)
  }
  showDialog.value = false
  editId.value = null
  page.value = 1
  await loadStats()
  loadList()
}

const handleDelete = async (row) => {
  await ElMessageBox.confirm('确定删除这条记录吗？', '提示', { type: 'warning' })
  await accounting.delete(row.id)
  ElMessage.success('已删除')
  loadStats()
  loadList()
}

watch(() => [year.value, month.value], renderCharts)

onMounted(() => {
  loadStats()
  loadList()
  window.addEventListener('resize', onResize)
  onEvent('accounting', () => { loadStats(); loadList() })
})

onBeforeUnmount(() => {
  window.removeEventListener('resize', onResize)
  monthChart?.dispose()
  sideChart?.dispose()
  pieExpenseChart?.dispose()
  pieIncomeChart?.dispose()
})
</script>

<style scoped lang="scss">
.page-title {
  margin-bottom: 6px;
  h2 { margin: 0; font-size: 20px; font-weight: 600; color: var(--text-1); }
}
.module-tabs {
  :deep(.el-tabs__header) { margin-bottom: 16px; }
  :deep(.el-tabs__item) { font-size: 14px; }
}
.page-header {
  display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 12px;
  margin-bottom: 16px;
  .header-left { display: flex; align-items: center; gap: 10px; }
  .header-right { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
}
.scope-hint { font-size: 12px; color: var(--text-3); }
.scope-select { width: 104px; }

/* 汇总卡：纸白底 + 语义色细条，金额承担色彩，避免大块高饱和色压屏 */
.summary-card {
  background: var(--bg-elevated);
  border: 1px solid var(--border);
  border-left: 3px solid var(--border);
  border-radius: var(--radius-md);
  padding: 18px 20px;
  display: flex; flex-direction: column; gap: 6px;
  min-height: 104px; justify-content: center;
  box-shadow: var(--shadow-1);
  color: var(--text-1);
  .label { font-size: 13px; color: var(--text-3); }
  .amount { font-size: 22px; font-weight: 600; word-break: break-all; font-variant-numeric: tabular-nums; }
  .delta { font-size: 12px; color: var(--text-3); }
  &.income { border-left-color: var(--success); .amount { color: var(--success); } }
  &.expense { border-left-color: var(--danger); .amount { color: var(--danger); } }
  &.balance { border-left-color: var(--primary); .amount { color: var(--primary); } }
  &.total { border-left-color: var(--accent-warm); .amount { color: var(--accent-warm); } }
}

.chart-row { margin-top: 16px; }
.card-box {
  background: var(--bg-elevated); border-radius: var(--radius-md); padding: 16px; margin-bottom: 16px;
  box-shadow: var(--shadow-1); border: 1px solid var(--border);
  .card-header {
    display: flex; justify-content: space-between; align-items: center; margin-bottom: 12px; gap: 12px; flex-wrap: wrap;
    h3 { font-size: 15px; margin: 0; font-weight: 600; color: var(--text-1); }
    .tip { font-size: 12px; color: var(--text-3); }
  }
}
.chart { width: 100%; }
.chart-main { height: 300px; }
.chart-pie { height: 260px; }

.ratio-cell { padding-right: 8px; }

.recorder-row {
  display: flex; gap: 12px; align-items: flex-start; margin-top: 16px; flex-wrap: wrap;
  .recorder-title { font-size: 13px; color: var(--text-3); line-height: 30px; }
  .recorder-chips { display: flex; gap: 8px; flex-wrap: wrap; }
  .recorder-chip {
    display: flex; align-items: center; gap: 8px; padding: 4px 12px; border-radius: var(--radius-lg);
    background: var(--bg-page); font-size: 12px; color: var(--text-2);
    .name { font-weight: 600; color: var(--text-1); }
    .num.income { color: var(--success); }
    .num.expense { color: var(--danger); }
  }
}

.filters { display: flex; gap: 8px; flex-wrap: wrap; }
.filter-item { width: 140px; }
.pagination { display: flex; justify-content: center; margin-top: 16px; }

@media (max-width: 768px) {
  .page-header { flex-direction: column; align-items: stretch; }
  .header-right { .el-button { flex: 1; } }
  .scope-select { flex: 1; width: auto; }
  .chart-main { height: 260px; }
  .chart-pie { height: 240px; }
  .filters { width: 100%; }
  .filter-item { flex: 1; width: auto; min-width: 100px; }
}
</style>
