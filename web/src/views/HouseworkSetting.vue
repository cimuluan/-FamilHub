<template>
  <div class="page-container">
    <div class="page-header">
      <h2>家务设置</h2>
      <div>
        <el-button type="success" @click="handleGenerate">生成本周排班</el-button>
        <el-button type="primary" @click="handleSave">保存设置</el-button>
      </div>
    </div>

    <div class="card-box">
      <p style="color: var(--text-3); margin-bottom: 16px">设置每周家务分工模板，生成排班后家庭成员可见并打卡</p>

      <div v-for="(item, i) in configItems" :key="i" class="config-row">
        <el-select v-model="item.weekday" placeholder="星期" style="width: 100px">
          <el-option v-for="d in 7" :key="d" :label="weekDayText(d)" :value="d" />
        </el-select>
        <el-input v-model="item.housework_name" placeholder="家务名称" style="flex: 1" />
        <el-select v-model="item.assignee_id" filterable placeholder="负责人" style="width: 150px">
          <el-option v-for="u in members" :key="u.id" :label="u.username" :value="u.id" />
        </el-select>
        <el-button text type="danger" @click="configItems.splice(i, 1)"><el-icon><Delete /></el-icon></el-button>
      </div>

      <el-button text type="primary" @click="configItems.push({ weekday: 1, housework_name: '', assignee_id: '' })">
        <el-icon><Plus /></el-icon> 添加家务项
      </el-button>
    </div>
  </div>
</template>

<script setup>
import { ref, onMounted } from 'vue'
import { housework, user } from '@/api'
import { ElMessage } from 'element-plus'

const configItems = ref([])
const members = ref([])

const weekDayText = (d) => ['', '周一', '周二', '周三', '周四', '周五', '周六', '周日'][d]

const loadData = async () => {
  const res = await housework.config()
  configItems.value = res.data.map(i => ({ weekday: i.weekday, housework_name: i.housework_name, assignee_id: i.assignee_id }))
  if (configItems.value.length === 0) {
    configItems.value = [{ weekday: 1, housework_name: '', assignee_id: '' }]
  }
}

const loadMembers = async () => {
  const res = await user.list({ pageSize: 100 })
  members.value = res.data.list.filter(u => u.status === 1)
}

const handleSave = async () => {
  const valid = configItems.value.filter(i => i.housework_name && i.assignee_id)
  await housework.setConfig({ items: valid })
  ElMessage.success('设置保存成功')
}

const handleGenerate = async () => {
  await handleSave()
  const now = new Date()
  const start = new Date(now.getFullYear(), 0, 1)
  const weekNum = Math.ceil(((now - start) / 86400000 + start.getDay() + 1) / 7)
  try {
    await housework.generateWeek({ week_number: weekNum })
    ElMessage.success('本周排班已生成')
  } catch (e) {
    // already generated
  }
}

onMounted(() => { loadData(); loadMembers() })
</script>

<style scoped>
.config-row { display: flex; gap: 8px; margin-bottom: 12px; align-items: center; }

@media (max-width: 768px) {
  .config-row {
    flex-direction: column;
    align-items: stretch;
    gap: 8px;
    .el-select, .el-input { width: 100% !important; }
  }
}
</style>
