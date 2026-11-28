<template>
  <div class="page-container">
    <div class="page-header">
      <h2>家庭日程</h2>
      <el-button type="primary" @click="showDialog = true"><el-icon><Plus /></el-icon> 添加日程</el-button>
    </div>

    <div class="card-box">
      <div class="calendar-header">
        <el-button text @click="prevMonth"><el-icon><ArrowLeft /></el-icon></el-button>
        <span class="month-title">{{ currentYear }}年{{ currentMonth + 1 }}月</span>
        <el-button text @click="nextMonth"><el-icon><ArrowRight /></el-icon></el-button>
        <el-button text @click="goToday" style="margin-left: 16px">今天</el-button>
      </div>

      <div class="calendar-grid">
        <div v-for="day in weekDays" :key="day" class="calendar-week">{{ day }}</div>
        <div v-for="i in firstDayOffset" :key="'e' + i" class="calendar-day empty"></div>
        <div v-for="day in daysInMonth" :key="day" class="calendar-day" :class="{ today: isToday(day), 'has-event': getDayEvents(day).length > 0 }">
          <div class="day-head">
            <span class="day-num">{{ day }}</span>
            <span class="day-lunar" :class="{ festival: lunarOfDay(day).festival }">{{ lunarOfDay(day).text }}</span>
          </div>
          <div class="day-events">
            <!-- 生日标记：来自成员资料里的生日（每年重复） -->
            <div v-for="b in getDayBirthdays(day)" :key="'b' + b.id" class="event-tag birthday" :title="`${b.username} 的生日`">
              🎂 {{ b.username }}
            </div>
            <div v-for="ev in getDayEvents(day)" :key="ev.id" class="event-tag" :class="ev.is_personal ? 'personal' : 'family'">
              {{ ev.title }}
            </div>
          </div>
        </div>
      </div>
    </div>

    <div class="card-box">
      <h3 style="margin-bottom: 16px">本月日程列表</h3>
      <el-timeline>
        <el-timeline-item v-for="item in monthEvents" :key="item.id" :timestamp="formatTime(item.start_time)" placement="top">
          <el-card>
            <div style="display: flex; justify-content: space-between; align-items: center">
              <div>
                <h4>{{ item.title }}</h4>
                <p style="color: var(--text-3); font-size: 13px">{{ item.detail }}</p>
              </div>
              <div>
                <el-tag :type="item.is_personal ? 'warning' : 'primary'" size="small">{{ item.is_personal ? '个人' : '家庭' }}</el-tag>
                <el-button v-if="canEdit(item)" text type="danger" size="small" @click="handleDelete(item)">删除</el-button>
              </div>
            </div>
          </el-card>
        </el-timeline-item>
      </el-timeline>
      <el-empty v-if="monthEvents.length === 0" description="本月暂无日程" />
    </div>

    <el-dialog v-model="showDialog" title="添加日程" width="500">
      <el-form ref="formRef" :model="form" :rules="rules" label-width="80px">
        <el-form-item label="标题" prop="title"><el-input v-model="form.title" /></el-form-item>
        <el-form-item label="详情"><el-input v-model="form.detail" type="textarea" :rows="2" /></el-form-item>
        <el-form-item label="分类"><el-input v-model="form.category" placeholder="如：家庭、学校、工作" /></el-form-item>
        <el-form-item label="开始时间" prop="start_time">
          <el-date-picker v-model="form.start_time" type="datetime" style="width: 100%" value-format="YYYY-MM-DD HH:mm:ss" />
        </el-form-item>
        <el-form-item label="结束时间">
          <el-date-picker v-model="form.end_time" type="datetime" style="width: 100%" value-format="YYYY-MM-DD HH:mm:ss" />
        </el-form-item>
        <el-form-item label="重复">
          <el-select v-model="form.repeat_rule" style="width: 100%">
            <el-option label="不重复" value="none" />
            <el-option label="每天" value="daily" />
            <el-option label="每周" value="weekly" />
            <el-option label="每月" value="monthly" />
          </el-select>
        </el-form-item>
        <el-form-item v-if="userStore.isParent" label="类型">
          <el-radio-group v-model="form.is_personal">
            <el-radio :value="0">家庭共享</el-radio>
            <el-radio :value="1">个人</el-radio>
          </el-radio-group>
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="showDialog = false">取消</el-button>
        <el-button type="primary" @click="handleSubmit">添加</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { ref, reactive, computed, watch, onMounted } from 'vue'
import { useUserStore } from '@/stores/user'
import { useRealtime } from '@/composables/useRealtime'
import { schedule, mail } from '@/api'
import { ElMessage, ElMessageBox } from 'element-plus'
import dayjs from 'dayjs'
import { lunarDateInfo } from '@/utils/lunar'

const userStore = useUserStore()
const { onEvent } = useRealtime()
const showDialog = ref(false)
const formRef = ref()
const events = ref([])
// 本月生日的成员（birthday 是出生日期，每年同月同日重复）
const birthdays = ref([])

const currentYear = ref(dayjs().year())
const currentMonth = ref(dayjs().month())

const weekDays = ['日', '一', '二', '三', '四', '五', '六']
const form = reactive({ title: '', detail: '', category: '家庭', start_time: '', end_time: '', repeat_rule: 'none', is_personal: 0 })
const rules = { title: [{ required: true, message: '请输入标题', trigger: 'blur' }], start_time: [{ required: true, message: '请选择时间', trigger: 'change' }] }

const firstDayOffset = computed(() => new Date(currentYear.value, currentMonth.value, 1).getDay())
const daysInMonth = computed(() => new Date(currentYear.value, currentMonth.value + 1, 0).getDate())

const monthEvents = computed(() => {
  const m = String(currentMonth.value + 1).padStart(2, '0')
  const y = String(currentYear.value)
  return events.value.filter(e => {
    const d = dayjs(e.start_time)
    return d.year() === currentYear.value && d.month() === currentMonth.value
  })
})

const getDayEvents = (day) => {
  return monthEvents.value.filter(e => dayjs(e.start_time).date() === day)
}

const getDayBirthdays = (day) => {
  return birthdays.value.filter(b => b.day === day)
}

const loadBirthdays = async () => {
  try {
    const res = await mail.birthdays({ year: currentYear.value, month: currentMonth.value + 1 })
    birthdays.value = res.data || []
  } catch (e) { /* 生日标记失败不影响日程 */ }
}

const isToday = (day) => {
  const now = dayjs()
  return now.year() === currentYear.value && now.month() === currentMonth.value && now.date() === day
}

// 农历显示：初一显示月名（如「正月」），其余显示日名；传统节日显示节日名
const lunarCache = new Map()
const lunarOfDay = (day) => {
  const key = `${currentYear.value}-${currentMonth.value}-${day}`
  if (lunarCache.has(key)) return lunarCache.get(key)
  const info = lunarDateInfo(currentYear.value, currentMonth.value + 1, day)
  const val = info
    ? { text: info.festival || info.dayCn, festival: !!info.festival, title: info.festival ? `${info.monthCn}${info.dayCn} · ${info.festival}` : `${info.monthCn}${info.dayCn}` }
    : { text: '', festival: false, title: '' }
  lunarCache.set(key, val)
  return val
}

const prevMonth = () => { if (currentMonth.value === 0) { currentMonth.value = 11; currentYear.value-- } else currentMonth.value-- }
const nextMonth = () => { if (currentMonth.value === 11) { currentMonth.value = 0; currentYear.value++ } else currentMonth.value++ }
const goToday = () => { currentYear.value = dayjs().year(); currentMonth.value = dayjs().month() }
// 切月份时日程和生日标记都要跟着换
watch([currentYear, currentMonth], () => { loadData(); loadBirthdays() })

const formatTime = (t) => dayjs(t).format('MM-DD HH:mm')

const canEdit = (item) => userStore.isParent || item.creator_id === userStore.user?.id

const loadData = async () => {
  const res = await schedule.list({ year: currentYear.value, month: currentMonth.value + 1 })
  events.value = res.data
}

const handleSubmit = async () => {
  await formRef.value.validate()
  await schedule.create(form)
  ElMessage.success('添加成功')
  showDialog.value = false
  Object.assign(form, { title: '', detail: '', category: '家庭', start_time: '', end_time: '', repeat_rule: 'none', is_personal: 0 })
  loadData()
}

const handleDelete = async (item) => {
  await ElMessageBox.confirm(`删除日程「${item.title}」？`, '提示', { type: 'warning' })
  await schedule.delete(item.id)
  ElMessage.success('已删除')
  loadData()
}

onMounted(() => {
  loadData()
  loadBirthdays()
  onEvent('schedule', () => loadData())
})
</script>

<style scoped lang="scss">
.calendar-header { display: flex; align-items: center; justify-content: center; gap: 8px; margin-bottom: 20px;
  .month-title { font-size: 18px; font-weight: 600; min-width: 160px; text-align: center; }
}
.calendar-grid { display: grid; grid-template-columns: repeat(7, 1fr); gap: 1px; background: var(--bg-subtle); border-radius: var(--radius-sm); overflow: hidden;
  .calendar-week { text-align: center; padding: 8px; background: var(--bg-page); font-weight: 600; font-size: 13px; color: var(--text-2); }
  .calendar-day { min-height: 80px; background: var(--bg-elevated); padding: 4px; display: flex; flex-direction: column;
    &.empty { background: var(--bg-page); }
    &.today { .day-num { background: var(--family-primary); color: #fff; border-radius: 50%; width: 24px; height: 24px; display: flex; align-items: center; justify-content: center; } }
    .day-head { display: flex; align-items: center; gap: 6px; margin-bottom: 4px; min-width: 0; }
    .day-num { font-size: 13px; color: var(--text-2); }
    .day-lunar { font-size: 11px; color: var(--text-3); white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
      &.festival { color: var(--el-color-danger); }
    }
    .day-events { flex: 1; overflow: hidden;
      .event-tag { font-size: 11px; padding: 2px 6px; border-radius: 4px; margin-bottom: 2px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
        &.family { background: var(--primary-soft); color: var(--family-primary); }
        &.personal { background: var(--el-color-warning-light-9); color: var(--accent-warm); }
        &.birthday { background: var(--accent-soft); color: var(--accent-warm); font-weight: 600; }
      }
    }
  }
}

@media (max-width: 768px) {
  .calendar-header {
    .month-title { font-size: 15px; min-width: 120px; }
  }
  .calendar-grid {
    .calendar-week { padding: 4px; font-size: 11px; }
    .calendar-day { min-height: 50px; padding: 2px;
      .day-num { font-size: 11px; }
      .day-events .event-tag { font-size: 9px; padding: 1px 3px; }
    }
  }
}
</style>
