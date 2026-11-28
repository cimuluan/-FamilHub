<template>
  <div class="page-container">
    <div class="page-header"><h2>个人中心</h2></div>

    <el-row :gutter="16">
      <el-col :xs="24" :sm="8">
        <div class="card-box profile-card">
          <el-avatar :size="80" :src="avatarUrl">{{ userStore.displayName.charAt(0) }}</el-avatar>
          <h3>{{ userStore.displayName }}</h3>
          <div class="role-tags">
            <el-tag :type="roleTagType" size="small">{{ roleText }}</el-tag>
            <el-tag v-if="userStore.isAuditor" type="warning" size="small">第二身份：审核员</el-tag>
            <el-tag v-if="userStore.isServerAdmin" type="success" size="small">第二身份：服务器管理员</el-tag>
          </div>
        </div>
      </el-col>

      <el-col :xs="24" :sm="16">
        <el-tabs v-model="activeTab">
          <el-tab-pane label="基本信息" name="info">
            <div class="card-box">
              <el-form :model="profileForm" label-width="100px">
                <el-form-item label="姓名"><el-input v-model="profileForm.username" /></el-form-item>
                <el-form-item label="手机号">
                  <el-input :value="userStore.user?.phone" disabled style="width: 220px" />
                  <el-button style="margin-left: 8px" @click="openPhoneDialog">修改手机号</el-button>
                  <div style="color: var(--text-3); font-size: 12px">修改需输入账户唯一码验证，唯一码见弹窗内提示</div>
                </el-form-item>
                <el-form-item label="邮箱">
                  <el-input v-model="emailForm.email" placeholder="用于接收公告邮件，留空表示解绑" />
                  <el-button style="margin-left: 8px" :loading="emailLoading" @click="handleBindEmail">保存邮箱</el-button>
                  <div style="color: var(--text-3); font-size: 12px">邮箱只用于接收公告通知；公告发布页仍需勾选「同时发送邮件」</div>
                </el-form-item>
                <el-form-item label="公告邮件推送">
                  <el-switch v-model="emailNotify" :disabled="!hasBoundEmail" :loading="notifyLoading"
                    :active-value="1" :inactive-value="0" @change="handleToggleNotify" />
                  <div style="color: var(--text-3); font-size: 12px">
                    {{ hasBoundEmail ? '关闭后即使已绑定邮箱，也不会再收到公告邮件' : '请先绑定邮箱后才能开启推送' }}
                  </div>
                </el-form-item>
                <el-form-item label="头像">
                  <el-upload
                    :show-file-list="false"
                    :before-upload="handleAvatarUpload"
                    accept=".jpg,.jpeg,.png,.gif,.webp"
                  >
                    <el-avatar :size="60" :src="avatarUrl">{{ userStore.displayName.charAt(0) }}</el-avatar>
                    <el-button text :loading="avatarLoading">更换头像</el-button>
                  </el-upload>
                </el-form-item>
                <el-form-item>
                  <el-button type="primary" @click="handleSaveProfile">保存修改</el-button>
                </el-form-item>
              </el-form>
            </div>

            <div class="card-box">
              <h3 style="margin-bottom: 16px">生日</h3>
              <template v-if="hasBirthday">
                <el-alert title="生日已设置过，如需修改请联系管理员" type="info" :closable="false" show-icon style="margin-bottom: 16px" />
                <el-form label-width="100px">
                  <el-form-item label="生日">
                    <span style="font-size: 16px; font-weight: 600">{{ userStore.user?.birthday }}</span>
                    <el-tag size="small" style="margin-left: 12px" :type="isLunarBirthday ? 'warning' : 'primary'">
                      {{ isLunarBirthday ? `农历 ${lunarBirthdayText}` : '公历' }}
                    </el-tag>
                  </el-form-item>
                </el-form>
              </template>
              <template v-else>
                <el-alert
                  title="还没有设置生日，可以自行设置一次；设置后如需修改请联系管理员"
                  type="warning" :closable="false" show-icon style="margin-bottom: 16px"
                />
                <el-form label-width="100px">
                  <el-form-item label="日期类型">
                    <el-radio-group v-model="birthdayForm.type">
                      <el-radio :value="0">公历</el-radio>
                      <el-radio :value="1">农历</el-radio>
                    </el-radio-group>
                  </el-form-item>
                  <el-form-item v-if="birthdayForm.type === 0" label="生日">
                    <el-date-picker v-model="birthdayForm.birthday" type="date" placeholder="选择生日" value-format="YYYY-MM-DD" style="width: 100%" />
                  </el-form-item>
                  <el-form-item v-else label="农历生日">
                    <div style="display: flex; gap: 8px; flex-wrap: wrap">
                      <el-select v-model="birthdayForm.lunarYear" style="width: 110px">
                        <el-option v-for="y in lunarYears" :key="y" :value="y" :label="`${y}年`" />
                      </el-select>
                      <el-select v-model="birthdayForm.lunarMonthSel" style="width: 110px">
                        <el-option v-for="opt in lunarMonthOptions" :key="opt.value" :value="opt.value" :label="opt.label" />
                      </el-select>
                      <el-select v-model="birthdayForm.lunarDay" style="width: 100px">
                        <el-option v-for="d in lunarDayOptions" :key="d" :value="d" :label="toChinaDay(d)" />
                      </el-select>
                    </div>
                  </el-form-item>
                  <el-form-item v-if="birthdayForm.type === 1" label="公历对照">
                    <span :style="lunarConverted ? '' : 'color: var(--el-color-danger)'">
                      {{ lunarConverted ? lunarConverted : '日期无效（该年无此闰月或日数超出）' }}
                    </span>
                  </el-form-item>
                  <el-form-item>
                    <el-button type="primary" @click="handleSetBirthday">设置生日</el-button>
                    <span style="margin-left: 12px; font-size: 12px; color: var(--text-3)">生日设置后不可自行修改，年满18岁将自动解锁投票权</span>
                  </el-form-item>
                </el-form>
              </template>
            </div>
          </el-tab-pane>

          <el-tab-pane label="修改密码" name="password">
            <div class="card-box">
              <el-form ref="pwdFormRef" :model="pwdForm" :rules="pwdRules" label-width="100px">
                <el-form-item label="旧密码" prop="oldPassword">
                  <el-input v-model="pwdForm.oldPassword" type="password" show-password />
                </el-form-item>
                <el-form-item label="新密码" prop="newPassword">
                  <el-input v-model="pwdForm.newPassword" type="password" show-password />
                </el-form-item>
                <el-form-item label="确认密码" prop="confirmPassword">
                  <el-input v-model="pwdForm.confirmPassword" type="password" show-password />
                </el-form-item>
                <el-form-item>
                  <el-button type="primary" @click="handleChangePassword">修改密码</el-button>
                </el-form-item>
              </el-form>
            </div>
          </el-tab-pane>

          <el-tab-pane label="隐私空间" name="privacy">
            <div class="card-box">
              <h3 style="margin-bottom: 16px">隐私云盘密码</h3>
              <el-alert
                v-if="!privacyLoaded"
                title="正在查询隐私空间状态..."
                type="info"
                :closable="false"
                show-icon
              />
              <el-alert
                v-else-if="!privacyConfigured"
                title="尚未创建隐私空间密码"
                description="首次在「云盘 → 隐私云盘」进入时会引导您创建六位数密码，创建完成后即可在这里修改。"
                type="warning"
                :closable="false"
                show-icon
              />
              <template v-else>
                <el-alert
                  title="密码为六位数字，用于进入云盘「隐私云盘」；解锁 24 小时后自动上锁，重开网站 / App 或手动点「锁定」也会立即上锁"
                  type="info"
                  :closable="false"
                  show-icon
                  style="margin-bottom: 16px"
                />
                <el-form :model="privacyForm" label-width="110px">
                  <el-form-item label="当前密码">
                    <el-input v-model="privacyForm.oldPassword" type="password" show-password maxlength="6" placeholder="六位数字" style="width: 220px" />
                  </el-form-item>
                  <el-form-item label="新密码">
                    <el-input v-model="privacyForm.newPassword" type="password" show-password maxlength="6" placeholder="六位数字" style="width: 220px" @input="privacyForm.newPassword = privacyForm.newPassword.replace(/\D/g, '')" />
                  </el-form-item>
                  <el-form-item label="确认新密码">
                    <el-input v-model="privacyForm.confirmPassword" type="password" show-password maxlength="6" placeholder="再次输入新密码" style="width: 220px" @input="privacyForm.confirmPassword = privacyForm.confirmPassword.replace(/\D/g, '')" />
                  </el-form-item>
                  <el-form-item>
                    <el-button type="primary" :loading="privacyLoading" @click="handleChangePrivacy">修改隐私密码</el-button>
                  </el-form-item>
                </el-form>
              </template>
            </div>
          </el-tab-pane>

          <el-tab-pane label="反馈中心" name="feedback">
            <div class="card-box">
              <h3 style="margin-bottom: 16px">提交反馈</h3>
              <el-form :model="feedbackForm" :rules="feedbackRules" ref="feedbackFormRef" label-width="80px">
                <el-form-item label="问题类型" prop="type">
                  <el-select v-model="feedbackForm.type" placeholder="请选择问题类型" style="width: 100%">
                    <el-option label="功能异常" value="功能异常" />
                    <el-option label="功能建议" value="功能建议" />
                    <el-option label="内容反馈" value="内容反馈" />
                    <el-option label="账号问题" value="账号问题" />
                    <el-option label="其他" value="其他" />
                  </el-select>
                </el-form-item>
                <el-form-item label="标题" prop="title">
                  <el-input v-model="feedbackForm.title" placeholder="请简要描述问题" />
                </el-form-item>
                <el-form-item label="详细描述" prop="content">
                  <el-input v-model="feedbackForm.content" type="textarea" :rows="5" placeholder="请详细描述您遇到的问题或建议" />
                </el-form-item>
                <el-form-item>
                  <el-button type="primary" :loading="feedbackLoading" @click="handleSubmitFeedback">提交反馈</el-button>
                </el-form-item>
              </el-form>
            </div>

            <div class="card-box">
              <h3 style="margin-bottom: 16px">我的反馈记录</h3>
              <el-empty v-if="feedbackList.length === 0" description="暂无反馈记录" />
              <div v-else>
                <div v-for="item in feedbackList" :key="item.id" class="feedback-item feedback-clickable" @click="openFeedbackDetail(item)">
                  <div class="feedback-header">
                    <el-tag size="small" :type="feedbackTypeColor(item.type)">{{ item.type }}</el-tag>
                    <span class="feedback-title">{{ item.title }}</span>
                    <el-tag size="small" :type="feedbackStatusType(item.status)" effect="dark">{{ feedbackStatusText(item.status) }}</el-tag>
                    <span class="feedback-time">{{ formatTime(item.create_time) }}</span>
                    <el-icon class="feedback-arrow"><ArrowRight /></el-icon>
                  </div>
                  <div class="feedback-content">{{ item.content }}</div>
                  <div v-if="item.reply" class="feedback-reply-summary">
                    <el-icon><ChatDotRound /></el-icon>
                    <span>{{ item.replier_name || '管理员' }} 已回复</span>
                    <span class="feedback-time">{{ formatTime(item.reply_time) }}</span>
                  </div>
                  <div v-else class="feedback-pending-reply">
                    <el-icon><Clock /></el-icon>
                    <span>等待回复中...</span>
                  </div>
                </div>
              </div>
            </div>

            <!-- Feedback Detail Dialog -->
            <el-dialog v-model="detailVisible" :title="`反馈详情 #${currentFeedback?.id || ''}`" width="600px" :class="{ 'dialog-mobile': isMobile }" top="8vh">
              <template v-if="currentFeedback">
                <div class="detail-section">
                  <div class="detail-meta">
                    <el-tag size="small" :type="feedbackTypeColor(currentFeedback.type)">{{ currentFeedback.type }}</el-tag>
                    <el-tag size="small" :type="feedbackStatusType(currentFeedback.status)" effect="dark">{{ feedbackStatusText(currentFeedback.status) }}</el-tag>
                    <span class="detail-time">提交于 {{ formatTime(currentFeedback.create_time) }}</span>
                  </div>
                  <h3 class="detail-title">{{ currentFeedback.title }}</h3>
                  <div class="detail-content">{{ currentFeedback.content }}</div>
                </div>

                <el-divider />

                <div v-if="currentFeedback.reply" class="detail-reply">
                  <div class="reply-meta">
                    <el-avatar :size="32" class="reply-avatar">{{ (currentFeedback.replier_name || '管').charAt(0) }}</el-avatar>
                    <div>
                      <div class="reply-name">{{ currentFeedback.replier_name || '管理员' }}</div>
                      <div class="reply-time">{{ formatTime(currentFeedback.reply_time) }}</div>
                    </div>
                  </div>
                  <div class="reply-text">{{ currentFeedback.reply }}</div>
                </div>
                <div v-else class="detail-no-reply">
                  <el-icon size="20"><ChatLineSquare /></el-icon>
                  <p>暂无回复，请耐心等待</p>
                </div>

                <div v-if="currentFeedback.resolve_time" class="detail-resolve">
                  <el-icon color="var(--success)"><CircleCheckFilled /></el-icon>
                  <span>已于 {{ formatTime(currentFeedback.resolve_time) }} 确认解决</span>
                </div>
              </template>

              <template #footer>
                <div v-if="currentFeedback && currentFeedback.status === 1" style="display: flex; gap: 12px; justify-content: flex-end;">
                  <el-button @click="detailVisible = false">关闭</el-button>
                  <el-button type="success" @click="handleConfirmResolved(currentFeedback)">
                    <el-icon><CircleCheck /></el-icon> 确认已解决
                  </el-button>
                </div>
                <span v-else>
                  <el-button @click="detailVisible = false">关闭</el-button>
                </span>
              </template>
            </el-dialog>
          </el-tab-pane>
        </el-tabs>
      </el-col>
    </el-row>

    <!-- 修改手机号：需输入账户唯一码验证（唯一码仅超管可查看，机制不变） -->
    <el-dialog v-model="phoneDialog" title="修改手机号" width="440px">
      <el-alert type="warning" :closable="false" style="margin-bottom: 16px">
        为保障账户安全，需输入本账户的「唯一码」作为授权凭证。唯一码请联系超管（管理员）获取。
      </el-alert>
      <el-form label-width="90px">
        <el-form-item label="当前手机号">
          <span style="font-weight: 600">{{ userStore.user?.phone }}</span>
        </el-form-item>
        <el-form-item label="输入唯一码">
          <el-input v-model="phoneForm.uniqueCode" placeholder="请输入账户唯一码 FH-XXXX-XXXX" maxlength="20" />
        </el-form-item>
        <el-form-item label="新手机号">
          <el-input v-model="phoneForm.phone" placeholder="请输入新手机号" maxlength="11" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="phoneDialog = false">取消</el-button>
        <el-button type="primary" :loading="phoneLoading" @click="handleChangePhone">确认修改</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { ref, reactive, computed, onMounted } from 'vue'
import { useUserStore } from '@/stores/user'
import { auth, feedback, privacy as privacyApi, privacyToken, userEmail, user } from '@/api'
import { ElMessage, ElMessageBox } from 'element-plus'
import { useBreakpoint } from '@/composables/useBreakpoint'
import dayjs from 'dayjs'
import { lunar2solar, lunarText as lunarTextCn, toChinaDay, toChinaMonth, leapMonth, monthDays, leapDays } from '@/utils/lunar'

const { isMobile } = useBreakpoint()

const userStore = useUserStore()
const activeTab = ref('info')
const pwdFormRef = ref()
const feedbackFormRef = ref()
const avatarLoading = ref(false)
const feedbackLoading = ref(false)

const profileForm = reactive({
  username: userStore.user?.username || ''
})
const emailForm = reactive({ email: userStore.user?.email || '' })
const emailLoading = ref(false)

// ---------- 公告邮件推送开关（2026-11-28） ----------
const emailNotify = ref(Number(userStore.user?.email_notify ?? 1))
const notifyLoading = ref(false)
const hasBoundEmail = computed(() => !!userStore.user?.email)
const handleToggleNotify = async (val) => {
  notifyLoading.value = true
  try {
    await userEmail.setEmailNotify(val)
    ElMessage.success(val ? '已开启公告邮件推送' : '已关闭公告邮件推送')
  } catch (e) {
    emailNotify.value = val ? 0 : 1
  } finally {
    notifyLoading.value = false
  }
}

// ---------- 修改手机号（唯一码授权，后端二次校验） ----------
const phoneDialog = ref(false)
const phoneLoading = ref(false)
const phoneForm = reactive({ uniqueCode: '', phone: '' })

const openPhoneDialog = () => {
  phoneForm.uniqueCode = ''
  phoneForm.phone = ''
  phoneDialog.value = true
}

const handleChangePhone = async () => {
  if (!phoneForm.uniqueCode.trim()) { ElMessage.warning('请输入账户唯一码'); return }
  if (!/^1[3-9]\d{9}$/.test(phoneForm.phone)) { ElMessage.warning('请输入正确的新手机号'); return }
  phoneLoading.value = true
  try {
    await user.changeMyPhone({ phone: phoneForm.phone, uniqueCode: phoneForm.uniqueCode.trim() })
    ElMessage.success('手机号修改成功，请使用新手机号登录')
    phoneDialog.value = false
    await userStore.fetchMe()
  } catch (e) {
    ElMessage.error(e?.response?.data?.message || '修改失败')
  } finally {
    phoneLoading.value = false
  }
}

const birthdayForm = reactive({
  type: 0,
  birthday: '',
  lunarYear: 1990, // 生日默认年份：1990（而不是今年，避免误设成新生儿）
  lunarMonthSel: '1',
  lunarDay: 1
})

// ---------- 生日（公历 / 农历） ----------
// birthday_self_set=1 表示已锁定（自行设置过或管理员锁定），管理员可解锁让用户重设
const hasBirthday = computed(() => !!userStore.user?.birthday || Number(userStore.user?.birthday_self_set) === 1)
const isLunarBirthday = computed(() => Number(userStore.user?.birthday_type) === 1)
const lunarBirthdayText = computed(() =>
  isLunarBirthday.value && userStore.user?.lunar_month
    ? lunarTextCn(userStore.user.lunar_month, userStore.user.lunar_day, Number(userStore.user.lunar_leap) === 1)
    : '')

const lunarYears = Array.from({ length: new Date().getFullYear() - 1939 }, (_, i) => 1940 + i)

// 月选项：平月 12 个；所选农历年有闰月时插入「闰X月」（value = `${m}|1`）
const lunarMonthOptions = computed(() => {
  const y = birthdayForm.lunarYear
  const opts = []
  const lm = Number(leapMonth(y)) || 0
  for (let m = 1; m <= 12; m++) {
    opts.push({ value: String(m), label: toChinaMonth(m) })
    if (lm === m) opts.push({ value: `${m}|1`, label: `闰${toChinaMonth(m)}` })
  }
  return opts
})

const parsedLunarMonth = computed(() => {
  const [m, leap] = String(birthdayForm.lunarMonthSel).split('|')
  return { m: Number(m) || 1, leap: leap === '1' }
})

const lunarDayOptions = computed(() => {
  const y = birthdayForm.lunarYear
  const { m, leap } = parsedLunarMonth.value
  const max = leap ? (leapDays(y) || monthDays(y, m)) : monthDays(y, m)
  return Array.from({ length: Math.max(max, 29) }, (_, i) => i + 1)
})

const lunarConverted = computed(() => {
  const { m, leap } = parsedLunarMonth.value
  const conv = lunar2solar(birthdayForm.lunarYear, m, birthdayForm.lunarDay, leap)
  return conv ? `${conv.cYear}-${String(conv.cMonth).padStart(2, '0')}-${String(conv.cDay).padStart(2, '0')}` : ''
})

const handleSetBirthday = async () => {
  let payload
  if (birthdayForm.type === 0) {
    if (!birthdayForm.birthday) { ElMessage.warning('请选择生日'); return }
    payload = { type: 0, birthday: birthdayForm.birthday }
  } else {
    if (!lunarConverted.value) { ElMessage.warning('农历日期无效，请重新选择'); return }
    const { m, leap } = parsedLunarMonth.value
    payload = { type: 1, lunar_year: birthdayForm.lunarYear, lunar_month: m, lunar_day: birthdayForm.lunarDay, lunar_leap: leap ? 1 : 0 }
  }
  await auth.setBirthday(payload)
  ElMessage.success('生日设置成功')
  userStore.fetchMe()
}

const pwdForm = reactive({ oldPassword: '', newPassword: '', confirmPassword: '' })
const pwdRules = {
  oldPassword: [{ required: true, message: '请输入旧密码', trigger: 'blur' }],
  newPassword: [{ required: true, message: '请输入新密码', trigger: 'blur' }, { min: 6, message: '密码至少6位', trigger: 'blur' }],
  confirmPassword: [{ required: true, message: '请确认密码', trigger: 'blur' }, { validator: (r, v, cb) => { v !== pwdForm.newPassword ? cb(new Error('两次密码不一致')) : cb() }, trigger: 'blur' }]
}

const feedbackForm = reactive({ type: '', title: '', content: '' })
const feedbackRules = {
  type: [{ required: true, message: '请选择问题类型', trigger: 'change' }],
  title: [{ required: true, message: '请输入标题', trigger: 'blur' }],
  content: [{ required: true, message: '请输入详细描述', trigger: 'blur' }]
}

const feedbackList = ref([])
const detailVisible = ref(false)
const currentFeedback = ref(null)

const avatarUrl = computed(() => {
  const avatar = userStore.user?.avatar
  if (!avatar) return ''
  if (avatar.startsWith('http')) return avatar
  return avatar
})

const roleText = computed(() => ({ 1: '普通账户', 2: '限制', 3: '正常', 4: '超管' }[userStore.role]))
const roleTagType = computed(() => ({ 1: 'info', 2: 'warning', 3: 'success', 4: 'danger' }[userStore.role]))

const formatTime = (t) => t ? dayjs(t).format('YYYY-MM-DD HH:mm') : ''
const feedbackStatusText = (s) => ({ 0: '待处理', 1: '处理中', 2: '已解决', 3: '已关闭' }[s])
const feedbackStatusType = (s) => ({ 0: 'warning', 1: 'primary', 2: 'success', 3: 'info' }[s])
const feedbackTypeColor = (t) => {
  const map = { '功能异常': 'danger', '功能建议': 'primary', '内容反馈': 'warning', '账号问题': 'danger', '其他': 'info' }
  return map[t] || 'info'
}

const handleSaveProfile = async () => {
  await auth.updateProfile({ username: profileForm.username })
  ElMessage.success('保存成功')
  userStore.fetchMe()
}

const handleBindEmail = async () => {
  emailLoading.value = true
  try {
    await userEmail.bind(emailForm.email)
    ElMessage.success(emailForm.email ? '邮箱绑定成功' : '已解绑邮箱')
    await userStore.fetchMe()
    emailNotify.value = Number(userStore.user?.email_notify ?? 1)
  } finally {
    emailLoading.value = false
  }
}

const handleChangePassword = async () => {
  await pwdFormRef.value.validate()
  await auth.changePassword({ oldPassword: pwdForm.oldPassword, newPassword: pwdForm.newPassword })
  ElMessage.success('密码修改成功')
  Object.assign(pwdForm, { oldPassword: '', newPassword: '', confirmPassword: '' })
  userStore.fetchMe()
}

// ---------- 隐私空间密码 ----------
const privacyLoaded = ref(false)
const privacyConfigured = ref(false)
const privacyLoading = ref(false)
const privacyForm = reactive({ oldPassword: '', newPassword: '', confirmPassword: '' })

const loadPrivacyStatus = async () => {
  try {
    const res = await privacyApi.status()
    privacyConfigured.value = !!res.data?.configured
  } catch { /* 忽略，保持未加载前的默认值 */ }
  privacyLoaded.value = true
}

const handleChangePrivacy = async () => {
  const { oldPassword, newPassword, confirmPassword } = privacyForm
  if (!/^\d{6}$/.test(oldPassword)) { ElMessage.warning('请输入当前的六位数字密码'); return }
  if (!/^\d{6}$/.test(newPassword)) { ElMessage.warning('新密码必须是六位数字'); return }
  if (newPassword !== confirmPassword) { ElMessage.warning('两次输入的新密码不一致'); return }
  privacyLoading.value = true
  try {
    await privacyApi.change({ oldPassword, password: newPassword, confirm: confirmPassword })
    ElMessage.success('隐私密码修改成功')
    // 旧解锁凭据已随密码失效，清掉让下次进入隐私空间重新解锁
    privacyToken.clear()
    Object.assign(privacyForm, { oldPassword: '', newPassword: '', confirmPassword: '' })
  } finally {
    privacyLoading.value = false
  }
}

const handleAvatarUpload = async (file) => {
  // Validate file size
  if (file.size > 5 * 1024 * 1024) {
    ElMessage.error('头像图片不能超过5MB')
    return false
  }

  avatarLoading.value = true
  try {
    const formData = new FormData()
    formData.append('avatar', file)
    const res = await auth.uploadAvatar(formData)
    ElMessage.success('头像上传成功')
    userStore.fetchMe()
  } catch (err) {
    ElMessage.error('头像上传失败')
  } finally {
    avatarLoading.value = false
  }
  return false
}

const handleSubmitFeedback = async () => {
  await feedbackFormRef.value.validate()
  feedbackLoading.value = true
  try {
    await feedback.submit(feedbackForm)
    ElMessage.success('反馈提交成功')
    Object.assign(feedbackForm, { type: '', title: '', content: '' })
    loadFeedback()
  } finally {
    feedbackLoading.value = false
  }
}

const loadFeedback = async () => {
  try {
    const res = await feedback.myList({ pageSize: 50 })
    feedbackList.value = res.data.list
  } catch {}
}

const handleConfirmResolved = async (item) => {
  await ElMessageBox.confirm(`确认反馈"${item.title}"已解决？`, '提示', { type: 'success' })
  await feedback.confirm(item.id)
  ElMessage.success('已确认解决')
  detailVisible.value = false
  loadFeedback()
}

const openFeedbackDetail = (item) => {
  currentFeedback.value = item
  detailVisible.value = true
}

onMounted(() => {
  loadFeedback()
  loadPrivacyStatus()
})
</script>

<style scoped lang="scss">
.profile-card { text-align: center; padding: 32px;
  h3 { margin: 16px 0 8px; font-size: 20px; }
}
.role-tags { display: flex; justify-content: center; gap: 6px; flex-wrap: wrap; }

.feedback-item {
  padding: 16px 0;
  border-bottom: 1px solid var(--border);

  .feedback-header {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-bottom: 8px;

    .feedback-title { font-weight: 600; flex: 1; }
    .feedback-time { color: var(--text-3); font-size: 12px; }
    .feedback-arrow { color: var(--text-3); margin-left: 4px; }
  }

  .feedback-content {
    color: var(--text-2);
    font-size: 14px;
    margin-bottom: 8px;
    white-space: pre-wrap;
    overflow: hidden;
    text-overflow: ellipsis;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
  }

  .feedback-reply-summary {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 13px;
    color: var(--family-primary);
    background: var(--primary-soft);
    border-radius: 6px;
    padding: 6px 12px;

    .feedback-time { color: var(--text-3); margin-left: auto; }
  }

  .feedback-pending-reply {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 13px;
    color: var(--text-3);
    padding: 6px 12px;
  }
}

.feedback-clickable {
  cursor: pointer;
  border-radius: var(--radius-sm);
  padding: 12px 16px;
  margin-bottom: 4px;
  transition: background 0.2s;

  &:hover {
    background: var(--bg-page);
  }
}

/* Detail dialog styles */
.detail-section {
  .detail-meta {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-bottom: 12px;

    .detail-time { color: var(--text-3); font-size: 12px; margin-left: auto; }
  }

  .detail-title {
    font-size: 18px;
    margin-bottom: 12px;
  }

  .detail-content {
    color: var(--text-2);
    font-size: 14px;
    line-height: 1.6;
    white-space: pre-wrap;
    background: var(--bg-page);
    border-radius: var(--radius-sm);
    padding: 16px;
  }
}

.detail-reply {
  .reply-meta {
    display: flex;
    align-items: center;
    gap: 10px;
    margin-bottom: 12px;

    .reply-avatar {
      background: var(--family-primary);
      color: #fff;
    }

    .reply-name { font-weight: 600; font-size: 14px; }
    .reply-time { color: var(--text-3); font-size: 12px; }
  }

  .reply-text {
    color: var(--text-1);
    font-size: 14px;
    line-height: 1.6;
    white-space: pre-wrap;
    background: var(--primary-soft);
    border-radius: var(--radius-sm);
    padding: 16px;
    border-left: 3px solid var(--family-primary);
  }
}

.detail-no-reply {
  text-align: center;
  padding: 32px 0;
  color: var(--text-3);

  p { margin-top: 8px; font-size: 14px; }
}

.detail-resolve {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 16px;
  font-size: 13px;
  color: var(--success);
  background: var(--el-color-success-light-9);
  border-radius: var(--radius-sm);
  padding: 10px 16px;
}
</style>
