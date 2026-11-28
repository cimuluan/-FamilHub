<template>
  <div class="budget-page">
    <!-- 工具条 -->
    <div class="toolbar">
      <div class="left">
        <el-select
          v-model="activeId"
          placeholder="选择分配方案"
          class="plan-select"
          :disabled="!plans.length"
          @change="onSwitchPlan"
        >
          <el-option v-for="p in plans" :key="p.id" :label="planLabel(p)" :value="p.id" />
        </el-select>
        <el-button @click="openCreate"><el-icon><Plus /></el-icon> 新建方案</el-button>
        <el-button v-if="current" @click="handleCopy">复制</el-button>
        <el-button v-if="current" type="danger" plain @click="handleDeletePlan">删除</el-button>
      </div>
      <div class="right">
        <span v-if="dirty" class="dirty-tag">有未保存修改</span>
        <!-- 必须带括号：直接 @click="save" 会把事件对象当成 silent 参数 -->
        <el-button type="primary" :disabled="!dirty" :loading="saving" @click="save()">保存</el-button>
      </div>
    </div>

    <!-- 空状态 -->
    <el-empty v-if="!plans.length" description="还没有分配方案，先建一个">
      <el-button type="primary" @click="openCreate"><el-icon><Plus /></el-icon> 新建分配方案</el-button>
    </el-empty>

    <template v-else-if="current">
      <!-- 汇总条 -->
      <div class="summary-bar">
        <div class="sum-item">
          <span class="k">资金总额</span>
          <div class="total-edit">
            <span class="cur">¥</span>
            <el-input-number
              v-model="draft.total_amount"
              :min="0"
              :precision="2"
              :controls="false"
              class="total-input"
              @change="markDirty"
            />
            <el-tooltip content="调整资金总额" placement="top">
              <el-button class="edit-total" text size="small" @click="openTotalDialog">
                <el-icon><EditPen /></el-icon>
              </el-button>
            </el-tooltip>
          </div>
        </div>
        <div class="sum-item">
          <span class="k">已分配</span>
          <span class="v allocated">¥{{ money(allocated) }}</span>
        </div>
        <div class="sum-item">
          <span class="k">剩余</span>
          <span class="v" :class="remaining < 0 ? 'over' : 'remaining'">{{ signed(remaining) }}</span>
        </div>
        <div class="sum-item grow">
          <el-progress
            :percentage="percent"
            :stroke-width="10"
            :status="percent >= 100 ? (remaining < 0 ? 'exception' : 'success') : ''"
            :format="() => `${percent.toFixed(1)}%`"
          />
        </div>
      </div>

      <!-- Excel 风格分配表 -->
      <div class="table-wrap">
        <table class="alloc-table">
          <colgroup>
            <col />
            <col style="width: 150px" />
            <col style="width: 170px" />
            <col style="width: 140px" />
            <col style="width: 140px" />
            <col style="width: 96px" />
          </colgroup>
          <thead>
            <tr>
              <th>分配配置</th>
              <th class="right">额度</th>
              <th class="center">存放位置</th>
              <th class="center fixed-col">总和</th>
              <th class="center fixed-col">统计</th>
              <th class="center">操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(it, i) in draft.items" :key="it._key">
              <td>
                <input
                  v-model="it.name"
                  class="cell-input"
                  placeholder="例如：饭钱"
                  maxlength="40"
                  @input="markDirty"
                />
              </td>
              <td>
                <input
                  v-model.number="it.amount"
                  type="number"
                  min="0"
                  step="0.01"
                  class="cell-input num"
                  placeholder="0.00"
                  @input="markDirty"
                />
              </td>
              <td class="loc-cell">
                <el-select
                  v-model="it.location"
                  filterable
                  allow-create
                  default-first-option
                  clearable
                  placeholder="未指定"
                  class="loc-select"
                  @change="markDirty"
                >
                  <!-- 显式的空选项：移动端没有 hover，清空不能只靠小叉 -->
                  <el-option label="不指定" value="" />
                  <el-option v-for="l in LOCATIONS" :key="l" :label="l" :value="l" />
                </el-select>
              </td>
              <td
                v-if="i === 0"
                :rowspan="Math.max(draft.items.length, 1)"
                class="fixed-col total-cell"
              >{{ money(draft.total_amount) }}</td>
              <td
                v-if="i === 0"
                :rowspan="Math.max(draft.items.length, 1)"
                class="fixed-col stat-cell"
              >{{ money(allocated) }}</td>
              <td class="center act-cell">
                <el-button text size="small" title="把剩余金额填入这一行" @click="fillRemaining(it)">余</el-button>
                <el-button text size="small" type="danger" title="删除该行" @click="removeItem(i)">删</el-button>
              </td>
            </tr>
            <tr v-if="!draft.items.length">
              <td colspan="6" class="no-data">还没有分配项，点下面的「添加分配项」开始</td>
            </tr>
          </tbody>
        </table>
      </div>

      <!-- 按存放位置汇总 -->
      <div v-if="byLocation.length" class="loc-summary">
        <span class="k">存放位置合计</span>
        <el-tag
          v-for="l in byLocation"
          :key="l.name"
          size="small"
          effect="plain"
          :type="l.name === '未指定' ? 'info' : ''"
        >{{ l.name }} ¥{{ money(l.total) }}</el-tag>
      </div>

      <div class="table-footer">
        <el-button plain @click="addItem"><el-icon><Plus /></el-icon> 添加分配项</el-button>
        <span class="hint">「余」把剩余额度整笔填入该行；总额改小后剩余会变负数</span>
      </div>
    </template>

    <!-- 调整资金总额 -->
    <el-dialog v-model="totalVisible" title="调整资金总额" width="460" :close-on-click-modal="false">
      <div class="total-dialog">
        <div class="cur-row">
          <div class="box">
            <span class="k">当前总额</span>
            <span class="v">¥{{ money(draft.total_amount) }}</span>
          </div>
          <div class="box">
            <span class="k">已分配</span>
            <span class="v blue">¥{{ money(allocated) }}</span>
          </div>
          <div class="box">
            <span class="k">剩余</span>
            <span class="v" :class="remaining < 0 ? 'red' : 'green'">{{ signed(remaining) }}</span>
          </div>
        </div>

        <div class="field">
          <span class="label">设为</span>
          <el-input-number
            v-model="totalForm.amount"
            :min="0"
            :precision="2"
            :controls="false"
            class="amount-input"
          />
          <span class="unit">元</span>
        </div>

        <div class="field">
          <span class="label">快捷增减</span>
          <div class="quick">
            <el-button v-for="d in DELTAS" :key="d" size="small" @click="applyDelta(d)">
              {{ d > 0 ? `+${d}` : d }}
            </el-button>
          </div>
        </div>

        <div class="field">
          <span class="label">对账</span>
          <el-button size="small" plain @click="totalForm.amount = Number(allocated.toFixed(2))">
            按已分配合计设为总额（剩余归零）
          </el-button>
        </div>

        <p class="tip">
          <template v-if="totalForm.amount > allocated">调整后剩余 ¥{{ money(totalForm.amount - allocated) }}</template>
          <template v-else-if="totalForm.amount < allocated">
            <span class="red">已超出总额 ¥{{ money(allocated - totalForm.amount) }}，剩余为负</span>
          </template>
          <template v-else>刚好分配完，剩余为 0</template>
        </p>
      </div>
      <template #footer>
        <el-button @click="totalVisible = false">取消</el-button>
        <el-button type="primary" :loading="saving" @click="confirmTotal">确定并保存</el-button>
      </template>
    </el-dialog>

    <!-- 新建方案 -->
    <el-dialog v-model="createVisible" title="新建分配方案" width="440" :close-on-click-modal="false">
      <el-form label-width="86px">
        <el-form-item label="方案名称">
          <el-input v-model="createForm.name" placeholder="如：工资分配" maxlength="40" />
        </el-form-item>
        <el-form-item label="资金总额">
          <el-input-number v-model="createForm.total_amount" :min="0" :precision="2" :controls="false" style="width: 100%" placeholder="本月可分配金额" />
        </el-form-item>
        <el-form-item label="归属月份">
          <el-date-picker v-model="createForm.period" type="month" value-format="YYYY-MM" placeholder="可不填" style="width: 100%" />
        </el-form-item>
        <el-form-item label="预置项目">
          <el-checkbox v-model="createForm.withTemplate">带入常用项目（饭钱 / 房租 / 攒钱 …）</el-checkbox>
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="createVisible = false">取消</el-button>
        <el-button type="primary" :loading="creating" @click="handleCreate">创建</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { ref, reactive, computed, onMounted } from 'vue'
import { budget } from '@/api'
import { ElMessage, ElMessageBox } from 'element-plus'
import dayjs from 'dayjs'

const DEFAULT_ITEMS = ['饭钱', '月租/会员/电费', '攒钱', '攒钱（强）', '零花钱', '给家里', '话费']

/** 常用存放位置，可直接输入自定义 */
const LOCATIONS = ['微信', '支付宝', '银行卡', '现金', '信用卡', '家人代管']
/** 总额快捷增减 */
const DELTAS = [1000, 500, 100, -100, -500, -1000]

const plans = ref([])
const activeId = ref(null)
const loading = ref(false)
const saving = ref(false)
const creating = ref(false)
const dirty = ref(false)
const createVisible = ref(false)
const totalVisible = ref(false)

const draft = reactive({ name: '', total_amount: 0, period: null, remark: '', items: [] })
const createForm = reactive({ name: '', total_amount: 0, period: null, withTemplate: true })
const totalForm = reactive({ amount: 0 })

let keySeq = 0
const nextKey = () => `k${++keySeq}`

const current = computed(() => plans.value.find((p) => p.id === activeId.value) || null)

const allocated = computed(() =>
  draft.items.reduce((acc, it) => acc + (Number(it.amount) || 0), 0)
)
const remaining = computed(() => (Number(draft.total_amount) || 0) - allocated.value)

/** 按存放位置汇总，方便核对每个账户要留多少钱 */
const byLocation = computed(() => {
  const map = new Map()
  draft.items.forEach((it) => {
    const key = String(it.location || '').trim() || '未指定'
    map.set(key, (map.get(key) || 0) + (Number(it.amount) || 0))
  })
  return [...map.entries()]
    .map(([name, total]) => ({ name, total }))
    .sort((a, b) => (a.name === '未指定' ? 1 : b.name === '未指定' ? -1 : b.total - a.total))
})
const percent = computed(() => {
  const total = Number(draft.total_amount) || 0
  if (total <= 0) return 0
  return Math.min(100, Math.max(0, (allocated.value / total) * 100))
})

const money = (v) => Number(v || 0).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
/** 带符号：负数写成 -¥700.00，而不是 ¥-700.00 */
const signed = (v) => {
  const n = Number(v) || 0
  return n < 0 ? `-¥${money(-n)}` : `¥${money(n)}`
}

// 只拼名称，金额在汇总条里已经有了，标签里塞太多会被截断
const planLabel = (p) => (p.period ? `${p.period} ${p.name}` : p.name)

const markDirty = () => { dirty.value = true }

/** 用服务端返回的方案填充草稿 */
const fillDraft = (plan) => {
  draft.name = plan.name
  draft.total_amount = Number(plan.total_amount) || 0
  draft.period = plan.period || null
  draft.remark = plan.remark || ''
  draft.items = (plan.items || []).map((it) => ({
    id: it.id,
    _key: nextKey(),
    name: it.name,
    amount: Number(it.amount) || 0,
    location: it.location || ''
  }))
  dirty.value = false
}

const loadPlans = async (keepId) => {
  loading.value = true
  try {
    const res = await budget.plans()
    plans.value = res.data.list || []
    const target = plans.value.find((p) => p.id === keepId) || plans.value[0]
    if (target) {
      activeId.value = target.id
      fillDraft(target)
    } else {
      activeId.value = null
    }
  } finally {
    loading.value = false
  }
}

/** 切方案前把未保存的改动拦一下 */
const onSwitchPlan = async (id) => {
  if (dirty.value) {
    try {
      await ElMessageBox.confirm('当前方案有未保存的修改，切换后会丢失，继续吗？', '提示', {
        type: 'warning',
        confirmButtonText: '丢弃并切换',
        cancelButtonText: '返回'
      })
    } catch (e) {
      // 取消：把下拉选回原方案
      activeId.value = plans.value.find((p) => p.id !== id)?.id ?? activeId.value
      return
    }
  }
  const target = plans.value.find((p) => p.id === id)
  if (target) fillDraft(target)
}

const addItem = () => {
  // 金额留空，让占位符提示要填，而不是先塞个 0
  draft.items.push({ id: null, _key: nextKey(), name: '', amount: '', location: '' })
  markDirty()
}

const removeItem = (index) => {
  draft.items.splice(index, 1)
  markDirty()
}

/** 把剩余额度整笔填进该行（替代原表里手算的百分比） */
const fillRemaining = (item) => {
  const rest = remaining.value
  if (rest <= 0) {
    ElMessage.info('当前没有可分配的剩余额度')
    return
  }
  item.amount = Number((Number(item.amount) || 0) + rest).toFixed(2)
  markDirty()
}

const save = async (silent = false) => {
  if (!current.value) return false
  const invalid = draft.items.find((it) => !String(it.name || '').trim() && Number(it.amount) > 0)
  if (invalid) {
    ElMessage.warning('有分配项填了金额但没写名称')
    return false
  }
  saving.value = true
  try {
    const res = await budget.update(current.value.id, {
      name: draft.name,
      total_amount: Number(draft.total_amount) || 0,
      period: draft.period,
      remark: draft.remark,
      items: draft.items.map((it, i) => ({
        id: it.id || undefined,
        name: String(it.name || '').trim(),
        amount: Number(it.amount) || 0,
        location: String(it.location || '').trim(),
        sort_order: i
      }))
    })
    const saved = res.data
    const idx = plans.value.findIndex((p) => p.id === saved.id)
    if (idx > -1) plans.value[idx] = saved
    fillDraft(saved)
    if (!silent) ElMessage.success('已保存')
    return true
  } catch (e) {
    return false
  } finally {
    saving.value = false
  }
}

/** 汇总条旁的铅笔：单独调整资金总额，确认后直接落库 */
const openTotalDialog = () => {
  totalForm.amount = Number(draft.total_amount) || 0
  totalVisible.value = true
}

const applyDelta = (d) => {
  totalForm.amount = Math.max(0, Number((Number(totalForm.amount || 0) + d).toFixed(2)))
}

const confirmTotal = async () => {
  const v = Math.max(0, Number(totalForm.amount) || 0)
  draft.total_amount = v
  markDirty()
  totalVisible.value = false
  const ok = await save(true)
  if (ok) ElMessage.success(`资金总额已改为 ¥${money(v)}`)
}

const openCreate = () => {
  createForm.name = `${dayjs().format('YYYY年M月')}工资分配`
  createForm.total_amount = 0
  createForm.period = dayjs().format('YYYY-MM')
  createForm.withTemplate = true
  createVisible.value = true
}

const handleCreate = async () => {
  const name = String(createForm.name || '').trim()
  if (!name) {
    ElMessage.warning('请填写方案名称')
    return
  }
  creating.value = true
  try {
    const items = createForm.withTemplate
      ? DEFAULT_ITEMS.map((n, i) => ({ name: n, amount: 0, sort_order: i }))
      : []
    const res = await budget.create({
      name,
      total_amount: Number(createForm.total_amount) || 0,
      period: createForm.period,
      items
    })
    createVisible.value = false
    plans.value.unshift(res.data)
    activeId.value = res.data.id
    fillDraft(res.data)
    ElMessage.success('已创建')
  } finally {
    creating.value = false
  }
}

const handleCopy = async () => {
  if (!current.value) return
  const res = await budget.copy(current.value.id, {
    name: `${draft.name}（副本）`,
    period: dayjs().format('YYYY-MM'),
    total_amount: Number(draft.total_amount) || 0
  })
  plans.value.unshift(res.data)
  activeId.value = res.data.id
  fillDraft(res.data)
  ElMessage.success('已复制为新方案')
}

const handleDeletePlan = async () => {
  if (!current.value) return
  await ElMessageBox.confirm(`确定删除方案「${draft.name}」吗？其中的分配项会一并删除。`, '删除确认', {
    type: 'warning',
    confirmButtonText: '删除'
  })
  await budget.remove(current.value.id)
  plans.value = plans.value.filter((p) => p.id !== current.value.id)
  if (plans.value.length) {
    activeId.value = plans.value[0].id
    fillDraft(plans.value[0])
  } else {
    activeId.value = null
  }
  dirty.value = false
  ElMessage.success('已删除')
}

onMounted(() => loadPlans())
</script>

<style scoped lang="scss">
.budget-page { display: flex; flex-direction: column; gap: 16px; }

.toolbar {
  display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap;
  .left, .right { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .dirty-tag { font-size: 12px; color: var(--accent-warm); background: var(--el-color-warning-light-9); padding: 3px 10px; border-radius: var(--radius-md); }
}
.plan-select { width: 260px; }

.summary-bar {
  display: flex; align-items: center; gap: 28px; flex-wrap: wrap;
  background: var(--bg-elevated); border-radius: var(--radius-md); padding: 16px 20px;
  box-shadow: var(--shadow-1);
  .sum-item { display: flex; flex-direction: column; gap: 6px; }
  .sum-item.grow { flex: 1; min-width: 160px; }
  .k { font-size: 12px; color: var(--text-3); }
  .v { font-size: 20px; font-weight: 700; }
  .v.allocated { color: var(--family-primary); }
  .v.remaining { color: var(--success); }
  .v.over { color: var(--danger); }
}
.total-edit {
  display: flex; align-items: center; gap: 4px;
  .cur { font-size: 16px; font-weight: 600; color: var(--text-1); }
  .total-input { width: 140px; }
  :deep(.el-input__inner) { font-size: 18px; font-weight: 700; }
  // 虚线下划线 + 聚焦变蓝，提示这个数字可以直接改
  :deep(.el-input__wrapper) {
    box-shadow: none; padding: 0 2px; background: transparent;
    border-bottom: 1px dashed var(--text-3); border-radius: 0;
    &:hover { border-bottom-color: var(--family-primary); }
  }
  :deep(.el-input__wrapper.is-focus) { border-bottom-color: var(--family-primary); background: var(--primary-soft); }
  .edit-total { padding: 2px 4px; margin-left: 2px; color: var(--text-3); &:hover { color: var(--family-primary); } }
}

.table-wrap {
  background: var(--bg-elevated); border-radius: var(--radius-md); overflow: hidden;
  box-shadow: var(--shadow-1);
  overflow-x: auto;
}

/* Excel 风格表格：合并的总和/统计两列常驻显示 */
.alloc-table {
  width: 100%; border-collapse: collapse; min-width: 780px;
  th, td { border: 1px solid var(--border); font-size: 14px; height: 44px; }
  th { background: var(--bg-page); font-weight: 600; color: var(--text-1); padding: 0 12px; height: 42px; text-align: left; }
  td { background: var(--bg-elevated); padding: 0; }
  tbody tr:hover td:not(.fixed-col) { background: var(--primary-soft); }
  .center { text-align: center; }
  .right { text-align: right; }
  .fixed-col { background: var(--primary-soft); font-weight: 700; text-align: center; font-variant-numeric: tabular-nums; }
  .total-cell { color: var(--text-1); font-size: 15px; }
  .stat-cell { color: var(--family-primary); font-size: 15px; }
  .no-data { text-align: center; color: var(--text-3); font-size: 13px; height: 64px; }
  .act-cell {
    white-space: nowrap;
    :deep(.el-button) { padding: 4px 6px; font-size: 13px; }
    :deep(.el-button + .el-button) { margin-left: 0; }
  }
}

/* 存放位置下拉：嵌在单元格里，去掉边框看着像普通输入 */
.loc-cell { padding: 0 6px !important; }
.loc-select {
  width: 100%;
  :deep(.el-select__wrapper) {
    box-shadow: none; background: transparent; min-height: 32px; padding: 0 4px;
    &:hover { background: var(--bg-page); }
  }
  :deep(.el-select__placeholder) { color: var(--text-3); font-size: 14px; }
}

.loc-summary {
  display: flex; align-items: center; gap: 8px; flex-wrap: wrap;
  background: var(--bg-elevated); border-radius: var(--radius-md); padding: 10px 16px;
  box-shadow: var(--shadow-1);
  .k { font-size: 12px; color: var(--text-3); margin-right: 4px; }
}

/* 调整资金总额 */
.total-dialog {
  display: flex; flex-direction: column; gap: 14px;
  .cur-row {
    display: flex; gap: 10px;
    .box {
      flex: 1; background: var(--bg-page); border-radius: var(--radius-sm); padding: 10px 12px;
      display: flex; flex-direction: column; gap: 4px;
      .k { font-size: 12px; color: var(--text-3); }
      .v { font-size: 17px; font-weight: 700; }
      .blue { color: var(--family-primary); } .green { color: var(--success); } .red { color: var(--danger); }
    }
  }
  .field { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
  .field .label { font-size: 13px; color: var(--text-2); width: 62px; flex: none; }
  .amount-input { width: 180px; }
  .unit { font-size: 13px; color: var(--text-3); }
  .quick { display: flex; gap: 6px; flex-wrap: wrap; }
  .tip { margin: 0; font-size: 12px; color: var(--text-3); }
  .tip .red { color: var(--danger); }
}

.cell-input {
  width: 100%; height: 42px; border: none; outline: none; background: transparent;
  padding: 0 12px; font-size: 14px; color: var(--text-1); font-family: inherit;
  &:focus { background: var(--primary-soft); }
  &::placeholder { color: var(--text-3); }
  &.num { text-align: right; padding-right: 14px; font-variant-numeric: tabular-nums; }
  &::-webkit-outer-spin-button, &::-webkit-inner-spin-button { -webkit-appearance: none; margin: 0; }
  -moz-appearance: textfield;
}

.table-footer {
  display: flex; align-items: center; gap: 12px; flex-wrap: wrap;
  .hint { font-size: 12px; color: var(--text-3); }
}

@media (max-width: 768px) {
  .toolbar { .left, .right { width: 100%; } .plan-select { flex: 1; width: auto; } }
  .summary-bar { gap: 16px; .sum-item.grow { width: 100%; } }
  .alloc-table { min-width: 680px; }
}
</style>
