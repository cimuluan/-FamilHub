<template>
  <div class="page-container">
    <el-page-header @back="router.back()" style="margin-bottom: 20px">
      <template #content>{{ isEdit ? '编辑政策' : '发布公告' }}</template>
    </el-page-header>

    <div class="card-box">
      <el-form ref="formRef" :model="form" :rules="rules" label-width="100px" size="large">
        <el-form-item v-if="!isEdit" label-width="0">
          <el-button type="primary" plain @click="aiDialog = true">
            <el-icon style="margin-right: 4px"><MagicStick /></el-icon>AI 帮我写
          </el-button>
          <span style="margin-left: 10px; color: var(--text-3); font-size: 13px">生成预览后填入编辑器，人工确认再发布</span>
        </el-form-item>
        <el-form-item label="标题" prop="title">
          <el-input v-model="form.title" placeholder="请输入政策标题" />
        </el-form-item>
        <el-form-item label="正文内容" prop="content">
          <div style="border: 1px solid var(--border); border-radius: 4px; width: 100%;">
            <Toolbar :editor="editorRef" :defaultConfig="toolbarConfig" style="border-bottom: 1px solid var(--border)" />
            <Editor
              v-model="form.content"
              :defaultConfig="editorConfig"
              style="height: 400px; overflow-y: hidden"
              @onCreated="handleCreated"
            />
          </div>
        </el-form-item>
        <el-form-item label="可见范围">
          <el-radio-group v-model="form.is_public">
            <el-radio :value="0">内部（仅家庭成员）</el-radio>
            <el-radio :value="1">公开（访客可见）</el-radio>
          </el-radio-group>
        </el-form-item>
        <el-form-item label="是否置顶">
          <el-switch v-model="form.is_top" :active-value="1" :inactive-value="0" />
        </el-form-item>
        <el-form-item v-if="!isEdit" label="邮件通知">
          <el-switch v-model="form.send_mail" :active-value="1" :inactive-value="0" />
          <span style="margin-left: 12px; color: var(--text-3); font-size: 13px">开启后向已绑定邮箱的启用成员发送公告邮件（默认关闭）</span>
        </el-form-item>
        <el-form-item>
          <el-button type="primary" :loading="loading" @click="handleSubmit">{{ isEdit ? '保存修改' : '发布公告' }}</el-button>
          <el-button @click="router.back()">取消</el-button>
        </el-form-item>
      </el-form>
    </div>
  </div>

  <!-- AI 帮我写：生成预览，不直接发布 -->
  <el-dialog v-model="aiDialog" title="AI 帮我写" width="680px" top="5vh" :close-on-click-modal="false">
    <el-form label-width="110px">
      <el-form-item label="主题" required>
        <el-input v-model="aiForm.topic" type="textarea" :rows="2" maxlength="2000" show-word-limit
          placeholder="如：整理原神近期活动资讯，重点写新活动与奖励" />
      </el-form-item>
      <el-form-item label="写作风格">
        <el-select v-model="aiForm.style" style="width: 220px">
          <el-option v-for="s in styleOptions" :key="s" :label="s" :value="s" />
        </el-select>
      </el-form-item>
      <el-form-item v-if="aiForm.style === '自定义'" label="风格补充">
        <el-input v-model="aiForm.custom_style" type="textarea" :rows="2" maxlength="1000" />
      </el-form-item>
      <el-form-item label="篇幅">
        <el-radio-group v-model="aiForm.length">
          <el-radio value="short">短</el-radio>
          <el-radio value="medium">中</el-radio>
          <el-radio value="long">长</el-radio>
        </el-radio-group>
      </el-form-item>
      <el-form-item label="内容来源">
        <el-radio-group v-model="aiForm.source_mode">
          <el-radio value="auto">自动联网</el-radio>
          <el-radio value="topic">只按主题</el-radio>
          <el-radio value="manual">人工素材</el-radio>
          <el-radio value="url">指定 URL</el-radio>
        </el-radio-group>
      </el-form-item>
      <el-form-item v-if="aiForm.source_mode === 'manual'" label="参考素材" required>
        <el-input v-model="aiForm.source_text" type="textarea" :rows="4" maxlength="10000" show-word-limit />
      </el-form-item>
      <el-form-item v-if="aiForm.source_mode === 'url'" label="参考 URL" required>
        <el-input v-for="(_, i) in aiForm.source_urls" :key="i" v-model="aiForm.source_urls[i]"
          style="margin-bottom: 6px" placeholder="https://..." />
        <el-button size="small" @click="aiForm.source_urls.push('')" :disabled="aiForm.source_urls.length >= 3">加一个地址</el-button>
      </el-form-item>
      <template v-if="aiResult">
        <el-divider content-position="left">生成结果</el-divider>
        <el-form-item label="标题">
          <el-input v-model="aiResult.title" />
        </el-form-item>
        <el-form-item label="预览">
          <div class="ai-preview" v-html="aiResult.content_html"></div>
        </el-form-item>
        <el-form-item label="来源">
          <el-link v-for="(s, i) in aiResult.sources" :key="i" :href="s" target="_blank"
            style="display: block; word-break: break-all">{{ s }}</el-link>
          <el-tag v-if="aiResult.degraded" type="warning" size="small">未联网，请核对内容</el-tag>
          <span v-else-if="!aiResult.sources?.length" style="color: var(--text-3); font-size: 13px">无来源</span>
        </el-form-item>
      </template>
    </el-form>
    <template #footer>
      <el-button @click="aiDialog = false">关闭</el-button>
      <el-button v-if="aiResult" type="primary" plain @click="fillFromAi">填入编辑器</el-button>
      <el-button type="primary" :loading="aiLoading" @click="handleGenerate">生成预览</el-button>
    </template>
  </el-dialog>
</template>

<script setup>
import { ref, reactive, shallowRef, onBeforeUnmount } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { policy, aiPolicy } from '@/api'
import { ElMessage } from 'element-plus'
import { Editor, Toolbar } from '@wangeditor/editor-for-vue'
import '@wangeditor/editor/dist/css/style.css'

const route = useRoute()
const router = useRouter()

const formRef = ref()
const loading = ref(false)
const isEdit = ref(false)
const editorRef = shallowRef()

const form = reactive({
  title: '',
  content: '',
  is_public: 0,
  is_top: 0,
  send_mail: 0,
  request_id: ''
})

const rules = {
  title: [{ required: true, message: '请输入标题', trigger: 'blur' }],
  content: [{ required: true, message: '请输入正文内容', trigger: 'blur' }]
}

const toolbarConfig = {}
const editorConfig = {
  placeholder: '请输入政策正文内容...',
  MENU_CONF: {}
}

const handleCreated = (editor) => {
  editorRef.value = editor
}

onBeforeUnmount(() => {
  if (editorRef.value) {
    editorRef.value.destroy()
  }
})

const loadData = async () => {
  if (route.query.id) {
    isEdit.value = true
    const res = await policy.detail(route.query.id)
    Object.assign(form, res.data)
  }
}

const handleSubmit = async () => {
  await formRef.value.validate()
  loading.value = true
  try {
    if (isEdit.value) {
      await policy.update(route.query.id, form)
      ElMessage.success('修改成功')
    } else {
      const requestId = form.request_id || (typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2)}`)
      const res = await policy.create({ ...form, request_id: requestId })
      ElMessage.success(res.data?.duplicate ? '公告已发布，未重复发送邮件' : '发布成功')
    }
    router.push('/policy')
  } finally {
    loading.value = false
  }
}

// ---------- AI 帮我写（只生成预览，人工确认后填入编辑器再走现有发布流程） ----------
const aiDialog = ref(false)
const aiLoading = ref(false)
const aiResult = ref(null)
const styleOptions = ['资讯简报', '家庭通知', '轻松科普', '正式公告', '自定义']
const aiForm = reactive({
  topic: '', style: '资讯简报', custom_style: '', length: 'medium',
  source_mode: 'auto', source_text: '', source_urls: ['']
})

const handleGenerate = async () => {
  if (!aiForm.topic.trim()) {
    ElMessage.warning('请先填写主题')
    return
  }
  aiLoading.value = true
  try {
    const res = await aiPolicy.generate({
      ...aiForm,
      source_urls: aiForm.source_mode === 'url' ? aiForm.source_urls.filter(Boolean) : []
    })
    aiResult.value = res.data
    if (res.data.degraded) ElMessage.warning('联网检索不可用，已按主题写作，请核对内容')
  } finally {
    aiLoading.value = false
  }
}

const fillFromAi = () => {
  if (!aiResult.value) return
  form.title = aiResult.value.title
  form.content = aiResult.value.content_html
  aiDialog.value = false
  ElMessage.success('已填入编辑器，请人工确认后再发布')
}

loadData()
</script>

<style scoped>
.ai-preview {
  border: 1px solid var(--border);
  border-radius: 4px;
  padding: 12px;
  max-height: 320px;
  overflow-y: auto;
  width: 100%;
  font-size: 14px;
  line-height: 1.7;
}
.ai-preview :deep(img) {
  max-width: 100%;
}
</style>
