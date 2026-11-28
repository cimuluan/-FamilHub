<template>
  <div class="page-container">
    <!-- 顶部：月份切换 + 月度汇总 -->
    <div class="card-box">
      <div class="card-header">
        <h3><el-icon><Timer /></el-icon> 家庭计工本 · {{ periodLabel }}</h3>
        <div class="header-tools">
          <el-date-picker
            v-model="periodMonth"
            type="month"
            format="YYYY年M月"
            value-format="YYYY-MM"
            :clearable="false"
            :disabled-date="disableFutureYear"
            @change="loadAll"
          />
        </div>
      </div>
      <div class="stat-row">
        <div class="stat-chip">
          <span class="chip-value">{{ summary.work_days }}</span>
          <span class="chip-label">出勤天数</span>
        </div>
        <div class="stat-chip">
          <span class="chip-value">{{ fmtH(summary.normal_hours) }}<i>h</i></span>
          <span class="chip-label">正常工时</span>
        </div>
        <div class="stat-chip warm">
          <span class="chip-value">{{ fmtH(summary.overtime_hours) }}<i>h</i></span>
          <span class="chip-label">加班工时</span>
        </div>
        <div class="stat-chip money">
          <span class="chip-value">¥{{ fmtMoney(summary.total_pay) }}</span>
          <span class="chip-label">本月工钱</span>
        </div>
      </div>
    </div>

    <el-row :gutter="16" class="main-grid">
      <!-- 左：记一笔 -->
      <el-col :xs="24" :md="14">
        <div class="card-box">
          <div class="card-header">
            <h3>{{ editingId ? '修改记录' : '记一笔' }}</h3>
            <el-button v-if="editingId" link type="info" @click="resetForm">取消修改</el-button>
          </div>
          <el-form label-width="86px" class="log-form">
            <el-form-item label="日期">
              <el-date-picker v-model="form.work_date" type="date" value-format="YYYY-MM-DD" :clearable="false" style="width: 100%" />
            </el-form-item>
            <el-form-item label="上班时间">
              <el-time-select v-model="form.clock_in" start="00:00" end="23:30" step="00:15" placeholder="几点开工" style="width: 100%" />
            </el-form-item>
            <el-form-item label="下班时间">
              <el-time-select v-model="form.clock_out" start="00:00" end="23:45" step="00:15" placeholder="几点收工（跨夜班会自动按次日算）" style="width: 100%" />
            </el-form-item>
            <el-form-item label="休息分钟">
              <el-input-number v-model="form.break_minutes" :min="0" :max="720" :step="10" style="width: 100%" />
            </el-form-item>
            <el-form-item label="备注">
              <el-input v-model="form.note" maxlength="100" placeholder="选填，比如今天顶了谁的班" />
            </el-form-item>

            <!-- 自动结算预览 -->
            <div class="settle-box" :class="{ 'no-data': !preview.valid }">
              <div class="settle-item">
                <span class="s-label">正常工时</span>
                <span class="s-value">{{ preview.valid ? fmtH(preview.normal_hours) + ' × ¥' + fmtMoney(setting.normal_rate) : '—' }}</span>
                <span class="s-pay">{{ preview.valid ? '¥' + fmtMoney(preview.normal_pay) : '' }}</span>
              </div>
              <div class="settle-item">
                <span class="s-label">加班工时</span>
                <span class="s-value">{{ preview.valid ? fmtH(preview.overtime_hours) + ' × ¥' + fmtMoney(setting.overtime_rate) : '—' }}</span>
                <span class="s-pay warm">{{ preview.valid ? '¥' + fmtMoney(preview.overtime_pay) : '' }}</span>
              </div>
              <div class="settle-item total">
                <span class="s-label">今天应得</span>
                <span class="s-value"></span>
                <span class="s-pay">¥{{ preview.valid ? fmtMoney(preview.total_pay) : '0.00' }}</span>
              </div>
              <p class="settle-tip">每天前 {{ setting.shift_hours }} 小时按正常时薪（¥{{ fmtMoney(setting.normal_rate) }}/h）结算，超出自动算加班（¥{{ fmtMoney(setting.overtime_rate) }}/h）</p>
            </div>

            <el-form-item label="手动金额">
              <div class="manual-line">
                <el-switch v-model="form.is_manual" />
                <span class="manual-tip">不想按小时算的日子，直接写今天给多少</span>
              </div>
            </el-form-item>
            <el-form-item v-if="form.is_manual" label="今天实得">
              <el-input-number v-model="form.manual_pay" :min="0" :precision="2" :step="10" style="width: 100%" />
            </el-form-item>

            <el-form-item>
              <el-button type="primary" :loading="saving" @click="submitLog">
                {{ editingId ? '保存修改' : '记下这一天' }}
              </el-button>
            </el-form-item>
          </el-form>
        </div>
      </el-col>

      <!-- 右：计工规则 -->
      <el-col :xs="24" :md="10">
        <div class="card-box">
          <div class="card-header">
            <h3>我的计工规则</h3>
            <el-tag v-if="settingDirty" type="warning" size="small">未保存</el-tag>
          </div>
          <el-form label-width="96px" class="setting-form">
            <el-form-item label="上班时长">
              <el-input-number v-model="settingForm.shift_hours" :min="1" :max="24" :step="0.5" style="width: 100%" @change="settingDirty = true">
                <template #append>小时/天</template>
              </el-input-number>
            </el-form-item>
            <el-form-item label="正常时薪">
              <el-input-number v-model="settingForm.normal_rate" :min="0" :precision="2" :step="1" style="width: 100%" @change="settingDirty = true">
                <template #append>元/小时</template>
              </el-input-number>
            </el-form-item>
            <el-form-item label="加班时薪">
              <el-input-number v-model="settingForm.overtime_rate" :min="0" :precision="2" :step="1" style="width: 100%" @change="settingDirty = true">
                <template #append>元/小时</template>
              </el-input-number>
            </el-form-item>
            <el-form-item label="默认休息">
              <el-input-number v-model="settingForm.break_minutes" :min="0" :max="720" :step="10" style="width: 100%" @change="settingDirty = true">
                <template #append>分钟/天</template>
              </el-input-number>
            </el-form-item>
            <el-form-item>
              <el-button type="primary" :loading="savingSetting" @click="saveSetting">保存规则</el-button>
            </el-form-item>
          </el-form>
          <div class="rule-note">
            <p>· 每天前 {{ setting.shift_hours }} 小时按正常时薪结算，超出部分自动算加班。</p>
            <p>· 结算规则对已有记录不追溯：改了规则后只影响之后新记的工。</p>
            <p>· 下班时间早于上班时间会按跨夜班结算（比如 21:00 下班记到次日）。</p>
            <p>· 每个账户的计工本互相独立，只有自己能看到。</p>
          </div>
        </div>
      </el-col>
    </el-row>

    <!-- 明细 -->
    <div class="card-box">
      <div class="card-header">
        <h3>{{ periodLabel }}明细</h3>
        <span class="count-tip">共 {{ list.length }} 天</span>
      </div>
      <el-table :data="list" stripe style="width: 100%" empty-text="这个月还没记过工，点上面「记一笔」开始吧">
        <el-table-column prop="work_date" label="日期" width="110">
          <template #default="{ row }">{{ row.work_date.slice(5) }}</template>
        </el-table-column>
        <el-table-column label="上班" width="80">
          <template #default="{ row }">{{ row.clock_in || '—' }}</template>
        </el-table-column>
        <el-table-column label="下班" width="80">
          <template #default="{ row }">{{ row.clock_out || '—' }}</template>
        </el-table-column>
        <el-table-column label="正常" width="80" align="center">
          <template #default="{ row }">{{ fmtH(row.normal_hours) }}h</template>
        </el-table-column>
        <el-table-column label="加班" width="80" align="center">
          <template #default="{ row }">
            <span :class="{ 'ot-text': row.overtime_hours > 0 }">{{ fmtH(row.overtime_hours) }}h</span>
          </template>
        </el-table-column>
        <el-table-column label="正常钱" width="100" align="right">
          <template #default="{ row }">¥{{ fmtMoney(row.normal_pay) }}</template>
        </el-table-column>
        <el-table-column label="加班钱" width="100" align="right">
          <template #default="{ row }">¥{{ fmtMoney(row.overtime_pay) }}</template>
        </el-table-column>
        <el-table-column label="当天合计" width="110" align="right">
          <template #default="{ row }">
            <span class="pay-strong">¥{{ fmtMoney(row.total_pay) }}</span>
            <el-tooltip v-if="row.is_manual" content="手动金额" placement="top"><el-icon class="manual-flag"><EditPen /></el-icon></el-tooltip>
          </template>
        </el-table-column>
        <el-table-column prop="note" label="备注" min-width="120" show-overflow-tooltip />
        <el-table-column label="操作" width="110" fixed="right">
          <template #default="{ row }">
            <el-button link type="primary" @click="startEdit(row)">修改</el-button>
            <el-popconfirm title="删掉这条记录？" @confirm="removeLog(row)">
              <template #reference><el-button link type="danger">删除</el-button></template>
            </el-popconfirm>
          </template>
        </el-table-column>
      </el-table>
    </div>
  </div>
</template>

<script setup>
import { computed, onMounted, reactive, ref } from 'vue'
import { ElMessage } from 'element-plus'
import { worklog } from '@/api'
import { useUserStore } from '@/stores/user'

const userStore = useUserStore()

const now = new Date()
const periodMonth = ref(`${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`)
// 统一把 periodMonth 规整成 'YYYY-MM'（picker 加了 value-format 后恒为字符串，这里防极端兜底）
const monthStr = () => {
  const v = periodMonth.value
  if (v instanceof Date) {
    return `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}`
  }
  return String(v || todayStr().slice(0, 7)).slice(0, 7)
}
const periodLabel = computed(() => {
  const [y, m] = monthStr().split('-')
  return `${y}年${Number(m)}月`
})

const list = ref([])
const summary = ref({ work_days: 0, normal_hours: 0, overtime_hours: 0, normal_pay: 0, overtime_pay: 0, total_pay: 0 })

const setting = ref({ shift_hours: 8, normal_rate: 0, overtime_rate: 0, break_minutes: 0 })
const settingForm = reactive({ shift_hours: 8, normal_rate: 0, overtime_rate: 0, break_minutes: 0 })
const settingDirty = ref(false)
const savingSetting = ref(false)

const form = reactive({ work_date: '', clock_in: '', clock_out: '', break_minutes: 0, is_manual: false, manual_pay: 0, note: '' })
const editingId = ref(null)
const saving = ref(false)
const lastLog = ref(null) // 最近一笔（跨月），记新一笔时预填上下班时间

const fmtMoney = (n) => (Math.round((Number(n) || 0) * 100) / 100).toFixed(2)
const fmtH = (n) => String(Math.round((Number(n) || 0) * 100) / 100)

// 与后端 settleWork 同一套规则，用于实时预览
const hmToMin = (hm) => {
  if (!hm) return null
  const [h, m] = String(hm).split(':').map(Number)
  if (Number.isNaN(h) || Number.isNaN(m)) return null
  return h * 60 + m
}
const r2 = (n) => Math.round(n * 100) / 100
const preview = computed(() => {
  const start = hmToMin(form.clock_in)
  const end = hmToMin(form.clock_out)
  if (start === null || end === null) return { valid: false, normal_hours: 0, overtime_hours: 0, normal_pay: 0, overtime_pay: 0, total_pay: 0 }
  const endAdj = end <= start ? end + 1440 : end
  const brk = Math.max(0, Number(form.break_minutes) || 0)
  const totalMin = Math.max(0, endAdj - start - brk)
  const shiftMin = Math.max(0, (Number(setting.value.shift_hours) || 0) * 60)
  const normalMin = Math.min(totalMin, shiftMin)
  const otMin = Math.max(0, totalMin - normalMin)
  const normal_hours = r2(normalMin / 60)
  const overtime_hours = r2(otMin / 60)
  const normal_pay = r2(normal_hours * (Number(setting.value.normal_rate) || 0))
  const overtime_pay = r2(overtime_hours * (Number(setting.value.overtime_rate) || 0))
  return { valid: true, normal_hours, overtime_hours, normal_pay, overtime_pay, total_pay: r2(normal_pay + overtime_pay) }
})

function disableFutureYear(d) {
  return d.getFullYear() > now.getFullYear() + 1
}

function applySetting(s) {
  setting.value = { ...s }
  Object.assign(settingForm, {
    shift_hours: Number(s.shift_hours) || 8,
    normal_rate: Number(s.normal_rate) || 0,
    overtime_rate: Number(s.overtime_rate) || 0,
    break_minutes: Number(s.break_minutes) || 0
  })
  settingDirty.value = false
}

async function loadAll() {
  const [y, m] = monthStr().split('-')
  const { data } = await worklog.list({ year: y, month: m })
  list.value = data.list || []
  summary.value = data.summary || summary.value
  lastLog.value = data.last || null
  applySetting(data.setting || setting.value)
  // 表单还空着（刚进页面）→ 用最近一笔的上下班时间预填
  if (!editingId.value && !form.clock_in && !form.clock_out && data.last) {
    form.clock_in = data.last.clock_in || ''
    form.clock_out = data.last.clock_out || ''
  }
}

async function saveSetting() {
  savingSetting.value = true
  try {
    const { data } = await worklog.saveSetting({ ...settingForm })
    applySetting(data)
    ElMessage.success('规则已保存')
    await loadAll()
  } catch (e) {
    ElMessage.error(e?.response?.data?.message || '保存失败')
  } finally {
    savingSetting.value = false
  }
}

function resetForm(keepTimes = false) {
  editingId.value = null
  // 记完一笔保留这次的上下班时间，方便连着记；取消修改/进页面则用最近一笔预填
  const src = keepTimes
    ? { clock_in: form.clock_in, clock_out: form.clock_out }
    : { clock_in: lastLog.value?.clock_in || '', clock_out: lastLog.value?.clock_out || '' }
  Object.assign(form, {
    work_date: todayStr(), clock_in: src.clock_in, clock_out: src.clock_out,
    break_minutes: Number(settingForm.break_minutes) || 0,
    is_manual: false, manual_pay: 0, note: ''
  })
}

const todayStr = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function startEdit(row) {
  editingId.value = row.id
  Object.assign(form, {
    work_date: row.work_date,
    clock_in: row.clock_in || '',
    clock_out: row.clock_out || '',
    break_minutes: Number(row.break_minutes) || 0,
    is_manual: !!row.is_manual,
    manual_pay: row.is_manual ? Number(row.manual_pay) || 0 : 0,
    note: row.note || ''
  })
  window.scrollTo({ top: 0, behavior: 'smooth' })
}

async function submitLog() {
  if (!form.work_date) return ElMessage.warning('先选个日期')
  if (!form.is_manual && (!form.clock_in || !form.clock_out)) {
    return ElMessage.warning('请填上班和下班时间（或改用手动金额）')
  }
  saving.value = true
  try {
    const payload = { ...form, manual_pay: form.is_manual ? form.manual_pay : null }
    if (editingId.value) {
      await worklog.update(editingId.value, payload)
      ElMessage.success('已保存')
    } else {
      await worklog.create(payload)
      ElMessage.success(`记好了，这一天 ¥${fmtMoney(form.is_manual ? form.manual_pay : preview.value.total_pay)}`)
    }
    resetForm(true)
    await loadAll()
  } catch (e) {
    const msg = e?.response?.data?.message
    ElMessage.error(msg || '保存失败')
  } finally {
    saving.value = false
  }
}

async function removeLog(row) {
  try {
    await worklog.remove(row.id)
    ElMessage.success('已删除')
    if (editingId.value === row.id) resetForm()
    await loadAll()
  } catch (e) {
    ElMessage.error(e?.response?.data?.message || '删除失败')
  }
}

onMounted(() => {
  resetForm()
  loadAll()
})
</script>

<style lang="scss" scoped>
.stat-row {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: var(--sp-3);
  margin-top: var(--sp-2);
}
.stat-chip {
  background: var(--primary-soft);
  border-radius: var(--radius-md);
  padding: var(--sp-3) var(--sp-4);
  display: flex;
  flex-direction: column;
  gap: 2px;
  .chip-value {
    font-size: 22px;
    font-weight: 700;
    color: var(--primary);
    i { font-style: normal; font-size: 13px; font-weight: 500; margin-left: 2px; }
  }
  .chip-label { font-size: 12px; color: var(--text-2); }
  &.warm { background: var(--accent-soft); .chip-value { color: var(--accent-warm); } }
  &.money { background: var(--bg-subtle); .chip-value { color: var(--success); } }
}

.main-grid { margin-top: var(--sp-4); }

.settle-box {
  background: var(--bg-subtle);
  border-radius: var(--radius-md);
  padding: var(--sp-3) var(--sp-4);
  margin: 0 0 var(--sp-4) 86px;
  &.no-data { opacity: .6; }
}
.settle-item {
  display: flex;
  align-items: baseline;
  gap: var(--sp-3);
  padding: 4px 0;
  .s-label { width: 64px; font-size: 13px; color: var(--text-2); flex-shrink: 0; }
  .s-value { font-size: 13px; color: var(--text-1); flex: 1; }
  .s-pay { font-size: 16px; font-weight: 700; color: var(--primary); min-width: 76px; text-align: right; }
  .s-pay.warm { color: var(--accent-warm); }
  &.total {
    border-top: 1px dashed var(--border-strong);
    margin-top: 4px;
    padding-top: 8px;
    .s-pay { font-size: 20px; color: var(--success); }
  }
}
.settle-tip { font-size: 12px; color: var(--text-3); margin-top: 6px; line-height: 1.6; }

.manual-line { display: flex; align-items: center; gap: var(--sp-3); }
.manual-tip { font-size: 12px; color: var(--text-3); }

.rule-note {
  border-top: 1px solid var(--border);
  padding-top: var(--sp-3);
  p { font-size: 12px; color: var(--text-3); line-height: 1.9; margin: 0; }
}

.count-tip { font-size: 13px; color: var(--text-3); }
.pay-strong { font-weight: 700; color: var(--success); }
.ot-text { color: var(--accent-warm); font-weight: 600; }
.manual-flag { margin-left: 4px; color: var(--text-3); vertical-align: -2px; }

@media (max-width: 760px) {
  .stat-row { grid-template-columns: repeat(2, 1fr); }
  .settle-box { margin-left: 0; }
  .log-form, .setting-form { :deep(.el-form-item__label) { font-size: 13px; } }
}
</style>
