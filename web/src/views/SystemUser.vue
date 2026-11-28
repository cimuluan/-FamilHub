<template>
  <div class="page-container">
    <div class="page-header">
      <h2>用户管理</h2>
      <el-button type="primary" @click="handleCheckAdult"><el-icon><Refresh /></el-icon> 执行年龄校验</el-button>
    </div>

    <div class="card-box" style="padding: 16px 24px; margin-bottom: 16px;">
      <el-row :gutter="16">
        <el-col :span="6"><el-input v-model="keyword" placeholder="搜索姓名/手机号" clearable @input="handleSearch" /></el-col>
        <el-col :span="6">
          <el-select v-model="roleFilter" placeholder="角色筛选" clearable @change="loadData">
            <el-option label="普通账户" :value="1" />
            <el-option label="限制" :value="2" />
            <el-option label="正常" :value="3" />
            <el-option label="超管" :value="4" />
          </el-select>
        </el-col>
      </el-row>
    </div>

    <div v-loading="loading">
      <el-table :data="list" stripe>
        <el-table-column prop="username" label="姓名" width="100" />
        <el-table-column prop="phone" label="手机号" width="140" />
        <el-table-column label="邮箱" min-width="180">
          <template #default="{ row }">{{ row.email || '—' }}</template>
        </el-table-column>
        <el-table-column label="角色" width="150">
          <template #default="{ row }">
            <el-tag :type="roleTagType(row.role)" size="small">{{ roleText(row.role) }}</el-tag>
            <el-tag v-if="Number(row.is_auditor) === 1" size="small" type="warning" style="margin-left: 4px">审核员</el-tag>
            <el-tag v-if="Number(row.is_server_admin) === 1" size="small" type="success" style="margin-left: 4px">服务器管理员</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="成年状态" width="100">
          <template #default="{ row }">
            <span v-if="row.birthday">{{ row.is_adult ? '成年' : '未成年' }}</span>
            <span v-else>-</span>
          </template>
        </el-table-column>
        <el-table-column prop="birthday" label="生日" width="120">
          <template #default="{ row }">{{ row.birthday || '-' }}</template>
        </el-table-column>
        <el-table-column label="状态" width="80">
          <template #default="{ row }"><el-tag :type="row.status === 1 ? 'success' : 'danger'" size="small">{{ row.status === 1 ? '正常' : '禁用' }}</el-tag></template>
        </el-table-column>
        <el-table-column prop="create_time" label="注册时间" width="160" />
        <el-table-column label="唯一码" width="170">
          <template #default="{ row }">
            <div class="code-cell">
              <span class="code-text">{{ visibleCodes.has(row.id) ? row.unique_code : maskCode(row.unique_code) }}</span>
              <el-button text size="small" @click="toggleCode(row)">
                <el-icon><component :is="visibleCodes.has(row.id) ? 'View' : 'Hide'" /></el-icon>
              </el-button>
              <el-button text size="small" @click="copyCode(row.unique_code)"><el-icon><DocumentCopy /></el-icon></el-button>
            </div>
          </template>
        </el-table-column>
        <el-table-column label="管理员备注" min-width="180">
          <template #default="{ row }">
            <span class="remark-text" :title="row.admin_remark">{{ row.admin_remark || '—' }}</span>
          </template>
        </el-table-column>
        <el-table-column label="操作" width="280" fixed="right">
          <template #default="{ row }">
            <el-dropdown @command="(cmd) => handleAction(cmd, row)" trigger="click">
              <el-button text><el-icon><Setting /></el-icon> 管理</el-button>
              <template #dropdown>
                <el-dropdown-menu>
                  <el-dropdown-item command="role">修改角色</el-dropdown-item>
                  <el-dropdown-item command="birthday">修改生日</el-dropdown-item>
                  <el-dropdown-item command="changePhone">修改手机号</el-dropdown-item>
                  <el-dropdown-item command="regenCode">重置唯一码</el-dropdown-item>
                  <el-dropdown-item command="remark">编辑备注</el-dropdown-item>
                  <el-dropdown-item command="resetPwd">重置密码</el-dropdown-item>
                  <el-dropdown-item :command="row.status === 1 ? 'disable' : 'enable'" divided>{{ row.status === 1 ? '禁用账号' : '启用账号' }}</el-dropdown-item>
                </el-dropdown-menu>
              </template>
            </el-dropdown>
          </template>
        </el-table-column>
      </el-table>
    </div>

    <div class="pagination" v-if="total > 0">
      <el-pagination v-model:current-page="page" :page-size="pageSize" :total="total" layout="prev, pager, next" @current-change="loadData" />
    </div>

    <!-- Role Dialog -->
    <el-dialog v-model="roleDialog" title="修改角色" width="400">
      <el-form label-width="80px">
        <el-form-item label="用户"><span>{{ currentUser?.username }}</span></el-form-item>
        <el-form-item label="角色">
          <el-select v-model="newRole" style="width: 100%">
            <el-option label="普通账户" :value="1" />
            <el-option label="限制" :value="2" />
            <el-option label="正常" :value="3" />
            <el-option label="超管" :value="4" />
          </el-select>
        </el-form-item>
        <el-form-item label="第二身份">
          <el-select v-model="newSecondIdentity" style="width: 100%">
            <el-option label="无" :value="0" />
            <el-option label="审核员" :value="1" />
            <el-option label="服务器管理员" :value="2" />
          </el-select>
          <div class="auditor-hint">审核员可在吾家「视频审核」页审核共享视频；服务器管理员可在「系统设置」管理服务器（含关机重启、版本推送）。第二身份二选一，不影响基础角色权限</div>
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="roleDialog = false">取消</el-button>
        <el-button type="primary" @click="confirmRole">确认</el-button>
      </template>
    </el-dialog>

    <!-- Birthday Dialog -->
    <el-dialog v-model="birthdayDialog" title="修改生日" width="520">
      <el-form label-width="90px">
        <el-form-item label="用户">
          <span>{{ currentUser?.username }}</span>
          <el-tag v-if="Number(currentUser?.birthday_type) === 1" size="small" type="warning" style="margin-left: 10px">
            当前：农历 {{ currentUser && currentBirthdayLunar }}
          </el-tag>
          <el-tag v-else-if="currentUser?.birthday" size="small" style="margin-left: 10px">当前：公历 {{ currentUser?.birthday }}</el-tag>
        </el-form-item>
        <el-form-item label="日期类型">
          <el-radio-group v-model="bdType">
            <el-radio :value="0">公历</el-radio>
            <el-radio :value="1">农历</el-radio>
          </el-radio-group>
        </el-form-item>
        <el-form-item v-if="bdType === 0" label="生日">
          <el-date-picker v-model="bdSolar" type="date" value-format="YYYY-MM-DD" style="width: 100%" />
        </el-form-item>
        <template v-else>
          <el-form-item label="农历生日">
            <div style="display: flex; gap: 8px; flex-wrap: nowrap">
              <el-select v-model="bdLunarYear" style="width: 112px">
                <el-option v-for="y in lunarYears" :key="y" :value="y" :label="`${y}年`" />
              </el-select>
              <el-select v-model="bdLunarMonthSel" style="width: 108px">
                <el-option v-for="opt in lunarMonthOptions" :key="opt.value" :value="opt.value" :label="opt.label" />
              </el-select>
              <el-select v-model="bdLunarDay" style="width: 96px">
                <el-option v-for="d in lunarDayOptions" :key="d" :value="d" :label="toChinaDay(d)" />
              </el-select>
            </div>
          </el-form-item>
          <el-form-item label="公历对照">
            <span :style="lunarConverted ? '' : 'color: var(--el-color-danger)'">
              {{ lunarConverted ? lunarConverted : '日期无效' }}
            </span>
          </el-form-item>
        </template>
        <el-form-item label="自设权限">
          <el-checkbox v-model="bdUnlock">允许该用户重新设置生日（解锁一次自设机会）</el-checkbox>
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="birthdayDialog = false">取消</el-button>
        <el-button type="primary" @click="confirmBirthday">确认</el-button>
      </template>
    </el-dialog>

    <!-- Reset Password Dialog -->
    <el-dialog v-model="pwdDialog" title="重置密码" width="400">
      <el-form label-width="80px">
        <el-form-item label="用户"><span>{{ currentUser?.username }}</span></el-form-item>
        <el-form-item label="新密码"><el-input v-model="newPassword" show-password /></el-form-item>
        <el-alert title="重置后用户下次登录需修改密码" type="warning" :closable="false" />
      </el-form>
      <template #footer>
        <el-button @click="pwdDialog = false">取消</el-button>
        <el-button type="primary" @click="confirmResetPwd">确认重置</el-button>
      </template>
    </el-dialog>

    <!-- Change Phone Dialog -->
    <el-dialog v-model="phoneDialog" title="修改手机号" width="440">
      <el-alert type="info" :closable="false" style="margin-bottom: 14px"
        title="为保障安全，需输入该账户的「唯一码」作为授权凭证后方可更换手机号。" />
      <el-form label-width="80px">
        <el-form-item label="用户"><span>{{ currentUser?.username }}（{{ currentUser?.phone }}）</span></el-form-item>
        <el-form-item label="唯一码">
          <el-input v-model="confirmCode" placeholder="请输入该账户的唯一码 FH-XXXX-XXXX">
            <template #append>
              <el-button text @click="copyCode(currentUser?.unique_code)">复制</el-button>
            </template>
          </el-input>
        </el-form-item>
        <el-form-item label="新手机号"><el-input v-model="newPhone" placeholder="请输入新手机号" maxlength="11" /></el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="phoneDialog = false">取消</el-button>
        <el-button type="primary" @click="confirmChangePhone">确认更换</el-button>
      </template>
    </el-dialog>

    <!-- Remark Dialog -->
    <el-dialog v-model="remarkDialog" title="编辑备注" width="440">
      <el-form label-width="80px">
        <el-form-item label="用户"><span>{{ currentUser?.username }}</span></el-form-item>
        <el-form-item label="管理员备注">
          <el-input v-model="newRemark" type="textarea" :rows="3" maxlength="500" show-word-limit placeholder="仅管理员在用户管理中可见，用户本人不可见" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="remarkDialog = false">取消</el-button>
        <el-button type="primary" @click="confirmRemark">保存</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { ref, onMounted, computed } from 'vue'
import { user } from '@/api'
import { ElMessage, ElMessageBox } from 'element-plus'
import { lunar2solar, solar2lunar, lunarText as lunarTextCn, toChinaDay, toChinaMonth, leapMonth, monthDays, leapDays } from '@/utils/lunar'

const list = ref([])
const loading = ref(false)
const page = ref(1)
const pageSize = ref(15)
const total = ref(0)
const keyword = ref('')
const roleFilter = ref('')

const roleDialog = ref(false)
const birthdayDialog = ref(false)
const pwdDialog = ref(false)
const phoneDialog = ref(false)
const remarkDialog = ref(false)
const newRemark = ref('')
const currentUser = ref(null)
const newRole = ref(1)
// 第二身份：0 无 / 1 审核员 / 2 服务器管理员
const newSecondIdentity = ref(0)
const newBirthday = ref('')

// ---------- 生日（公历 / 农历） ----------
const bdType = ref(0)
const bdSolar = ref('')
const bdLunarYear = ref(1990)
const bdLunarMonthSel = ref('1')
const bdLunarDay = ref(1)
const bdUnlock = ref(false)

const currentBirthdayLunar = computed(() =>
  currentUser.value?.lunar_month ? lunarTextCn(currentUser.value.lunar_month, currentUser.value.lunar_day, Number(currentUser.value.lunar_leap) === 1) : '')

const lunarYears = Array.from({ length: new Date().getFullYear() - 1939 }, (_, i) => 1940 + i)

const lunarMonthOptions = computed(() => {
  const y = bdLunarYear.value
  const opts = []
  const lm = Number(leapMonth(y)) || 0
  for (let m = 1; m <= 12; m++) {
    opts.push({ value: String(m), label: toChinaMonth(m) })
    if (lm === m) opts.push({ value: `${m}|1`, label: `闰${toChinaMonth(m)}` })
  }
  return opts
})

const parsedBdLunarMonth = computed(() => {
  const [m, leap] = String(bdLunarMonthSel.value).split('|')
  return { m: Number(m) || 1, leap: leap === '1' }
})

const lunarDayOptions = computed(() => {
  const y = bdLunarYear.value
  const { m, leap } = parsedBdLunarMonth.value
  const max = leap ? (leapDays(y) || monthDays(y, m)) : monthDays(y, m)
  return Array.from({ length: Math.max(max, 29) }, (_, i) => i + 1)
})

const lunarConverted = computed(() => {
  const { m, leap } = parsedBdLunarMonth.value
  const conv = lunar2solar(bdLunarYear.value, m, bdLunarDay.value, leap)
  return conv ? `${conv.cYear}-${String(conv.cMonth).padStart(2, '0')}-${String(conv.cDay).padStart(2, '0')}` : ''
})
const newPassword = ref('')
const newPhone = ref('')
const confirmCode = ref('')
const visibleCodes = ref(new Set())

const roleText = (r) => ({ 1: '普通账户', 2: '限制', 3: '正常', 4: '超管' }[r])
const roleTagType = (r) => ({ 1: 'info', 2: 'warning', 3: 'success', 4: 'danger' }[r])
const maskCode = (code) => code ? code.slice(0, 3) + '-****-****' : '-'
const toggleCode = (row) => {
  const next = new Set(visibleCodes.value)
  next.has(row.id) ? next.delete(row.id) : next.add(row.id)
  visibleCodes.value = next
}
const copyCode = async (code) => {
  if (!code) return
  try { await navigator.clipboard.writeText(code); ElMessage.success('已复制唯一码') }
  catch { ElMessage.info('唯一码：' + code) }
}

const loadData = async () => {
  loading.value = true
  try {
    const res = await user.list({ page: page.value, pageSize: pageSize.value, keyword: keyword.value, role: roleFilter.value })
    list.value = res.data.list
    total.value = res.data.total
  } finally {
    loading.value = false
  }
}

let searchTimer
const handleSearch = () => { clearTimeout(searchTimer); searchTimer = setTimeout(() => { page.value = 1; loadData() }, 300) }

const handleAction = (cmd, row) => {
  currentUser.value = row
  if (cmd === 'role') {
    newRole.value = row.role
    newSecondIdentity.value = Number(row.is_auditor) === 1 ? 1 : (Number(row.is_server_admin) === 1 ? 2 : 0)
    roleDialog.value = true
  }
  else if (cmd === 'birthday') {
    currentUser.value = row
    bdUnlock.value = false
    if (Number(row.birthday_type) === 1) {
      bdType.value = 1
      // 生日存的是公历，反推农历年（跨春节的 1、2 月也能对上）
      const l = row.birthday ? solar2lunar(Number(row.birthday.slice(0, 4)), Number(row.birthday.slice(5, 7)), Number(row.birthday.slice(8, 10))) : null
      bdLunarYear.value = l ? l.lYear : (Number(row.birthday?.slice(0, 4)) || 1990)
      bdLunarMonthSel.value = Number(row.lunar_leap) === 1 ? `${row.lunar_month}|1` : String(row.lunar_month || 1)
      bdLunarDay.value = Number(row.lunar_day) || 1
    } else {
      bdType.value = 0
      bdSolar.value = row.birthday || ''
    }
    birthdayDialog.value = true
  }
  else if (cmd === 'resetPwd') { newPassword.value = ''; pwdDialog.value = true }
  else if (cmd === 'changePhone') { newPhone.value = ''; confirmCode.value = ''; phoneDialog.value = true }
  else if (cmd === 'regenCode') { handleRegenCode(row) }
  else if (cmd === 'remark') { newRemark.value = row.admin_remark || ''; remarkDialog.value = true }
  else if (cmd === 'disable') { handleStatus(row, 0) }
  else if (cmd === 'enable') { handleStatus(row, 1) }
}

// 修改角色 + 第二身份：审核员只多「审核共享视频」，服务器管理员只多「进系统设置」，均不影响基础角色
const confirmRole = async () => {
  await user.updateRole(currentUser.value.id, { role: newRole.value })
  const currentIdentity = Number(currentUser.value.is_auditor) === 1 ? 1 : (Number(currentUser.value.is_server_admin) === 1 ? 2 : 0)
  if (currentIdentity !== newSecondIdentity.value) {
    await user.setSecondIdentity(currentUser.value.id, { identity: newSecondIdentity.value })
  }
  ElMessage.success('已保存')
  roleDialog.value = false
  loadData()
}

const confirmBirthday = async () => {
  let payload
  if (bdType.value === 0) {
    if (!bdSolar.value) { ElMessage.warning('请选择公历生日'); return }
    payload = { type: 0, birthday: bdSolar.value, unlock: bdUnlock.value ? 1 : 0 }
  } else {
    if (!lunarConverted.value) { ElMessage.warning('农历日期无效，请重新选择'); return }
    const { m, leap } = parsedBdLunarMonth.value
    payload = { type: 1, lunar_year: bdLunarYear.value, lunar_month: m, lunar_day: bdLunarDay.value, lunar_leap: leap ? 1 : 0, unlock: bdUnlock.value ? 1 : 0 }
  }
  await user.updateBirthday(currentUser.value.id, payload)
  ElMessage.success('生日已更新')
  birthdayDialog.value = false
  loadData()
}

const confirmResetPwd = async () => {
  if (!newPassword.value) { ElMessage.warning('请输入新密码'); return }
  await user.resetPassword(currentUser.value.id, { newPassword: newPassword.value })
  ElMessage.success('密码已重置')
  pwdDialog.value = false
}

const handleStatus = async (row, status) => {
  await ElMessageBox.confirm(`确定${status === 0 ? '禁用' : '启用'}账号「${row.username}」吗？`, '提示', { type: 'warning' })
  await user.updateStatus(row.id, { status })
  ElMessage.success('操作成功')
  loadData()
}

const handleCheckAdult = async () => {
  const res = await user.checkAdult()
  ElMessage.success(res.message)
  loadData()
}

const confirmChangePhone = async () => {
  if (!/^1[3-9]\d{9}$/.test(newPhone.value)) { ElMessage.warning('请输入正确的手机号'); return }
  if (!confirmCode.value.trim()) { ElMessage.warning('请输入账户唯一码'); return }
  await user.changePhone(currentUser.value.id, { phone: newPhone.value, uniqueCode: confirmCode.value.trim() })
  ElMessage.success('手机号已更新')
  phoneDialog.value = false
  loadData()
}

const handleRegenCode = async (row) => {
  await ElMessageBox.confirm(`确定重置「${row.username}」的唯一码吗？旧码将立即失效。`, '提示', { type: 'warning' })
  const res = await user.regenerateCode(row.id)
  ElMessage.success('唯一码已重置：' + res.data.unique_code)
  loadData()
}

const confirmRemark = async () => {
  await user.updateRemark(currentUser.value.id, { remark: newRemark.value })
  ElMessage.success('备注已保存')
  remarkDialog.value = false
  loadData()
}

onMounted(loadData)
</script>

<style scoped>
.pagination { display: flex; justify-content: center; margin-top: 20px; }
.code-cell { display: flex; align-items: center; gap: 2px; }
.auditor-hint { font-size: 12px; color: var(--text-3); line-height: 1.5; margin-top: 4px; }
.remark-text { color: var(--text-2); word-break: break-all; }
.code-text { font-family: 'Courier New', monospace; font-size: 13px; letter-spacing: 0.5px; color: var(--text-2); }
</style>
