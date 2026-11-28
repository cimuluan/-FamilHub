<template>
  <div class="page-container">
    <!-- 顶部：记一笔（词条项对齐购物车模板） -->
    <div class="card-box">
      <div class="card-header">
        <h3><el-icon><ShoppingCart /></el-icon> 记一笔想买的</h3>
        <div class="header-tools">
          <el-button type="success" plain :loading="exporting" @click="handleExport">导出 Excel</el-button>
        </div>
      </div>
      <el-form :model="form" inline class="cart-form">
        <el-form-item label="分类">
          <el-select v-model="form.category" filterable allow-create placeholder="选或输" style="width: 130px" clearable>
            <el-option v-for="c in CATEGORY_PRESETS" :key="c" :label="c" :value="c" />
          </el-select>
        </el-form-item>
        <el-form-item label="物品" required>
          <el-input v-model="form.item_name" maxlength="100" placeholder="想买什么" style="width: 180px" @keyup.enter="submitItem" />
        </el-form-item>
        <el-form-item label="平台">
          <el-select v-model="form.platform" filterable allow-create placeholder="选或输" style="width: 110px" clearable>
            <el-option v-for="p in PLATFORM_PRESETS" :key="p" :label="p" :value="p" />
          </el-select>
        </el-form-item>
        <el-form-item label="数量">
          <el-input-number v-model="form.quantity" :min="1" :max="999" style="width: 100px" />
        </el-form-item>
        <el-form-item label="购买选择">
          <el-input v-model="form.spec" maxlength="50" placeholder="颜色/规格" style="width: 130px" />
        </el-form-item>
        <el-form-item label="价格">
          <el-input-number v-model="form.price" :min="0" :precision="2" :step="10" style="width: 130px" />
        </el-form-item>
        <el-form-item label="备注">
          <el-input v-model="form.note" maxlength="100" placeholder="选填" style="width: 150px" />
        </el-form-item>
        <el-form-item>
          <el-button type="primary" :loading="saving" @click="submitItem">{{ editId ? '保存修改' : '加入购物车' }}</el-button>
          <el-button v-if="editId" @click="resetForm">取消修改</el-button>
        </el-form-item>
      </el-form>
    </div>

    <el-row :gutter="16" class="main-grid">
      <!-- 筛选 + 明细 -->
      <el-col :span="24">
        <div class="card-box">
          <div class="card-header">
            <h3>我的购物车</h3>
            <span class="count-tip filter-tip">
              <el-icon><Check /></el-icon>
              {{ filterSavedTip ? '筛选已自动保存到云端' : '筛选条件云端记忆，换设备不丢失' }}
            </span>
          </div>
          <div class="filter-row">
            <el-input v-model="filters.keyword" placeholder="搜物品 / 规格 / 备注" clearable class="filter-item kw" @input="debouncedLoad" />
            <el-select v-model="filters.category" placeholder="分类全选" multiple collapse-tags collapse-tags-tooltip filterable class="filter-item" @change="loadAll">
              <el-option v-for="c in options.category" :key="c" :label="c" :value="c" />
            </el-select>
            <el-select v-model="filters.platform" placeholder="平台全选" multiple collapse-tags collapse-tags-tooltip filterable class="filter-item" @change="loadAll">
              <el-option v-for="p in options.platform" :key="p" :label="p" :value="p" />
            </el-select>
            <el-select v-model="filters.status" placeholder="状态全选" multiple collapse-tags collapse-tags-tooltip class="filter-item" @change="loadAll">
              <el-option v-for="s in STATUS_LIST" :key="s" :label="s" :value="s" />
            </el-select>
            <el-select v-model="filters.sort" placeholder="默认最新" clearable class="filter-item" @change="loadAll">
              <el-option label="价格从低到高" value="price_asc" />
              <el-option label="价格从高到低" value="price_desc" />
            </el-select>
            <el-button :icon="Refresh" circle @click="clearFilters" title="清空筛选" />
          </div>

          <!-- 多选汇总条：勾选哪些商品，实时算这批要花多少钱 -->
          <div v-if="selectedRows.length" class="selected-bar">
            <el-icon><Finished /></el-icon>
            <el-tag v-if="focusPaid !== null" size="small" :type="focusPaid ? 'success' : 'warning'">{{ focusPaid ? '已购商品' : '未购商品' }}</el-tag>
            <span>已选 <b>{{ selectedRows.length }}</b> 件，共需要 <b class="sel-money">¥{{ fmtMoney(selectedTotal) }}</b><span class="sel-note">（按标价 × 数量）</span></span>
            <!-- 勾选的全是已购商品时，按钮切换为「一键删除」清理记录 -->
            <el-button v-if="allSelectedPaid" type="danger" size="small" :loading="batchRemoving" @click="batchRemove">一键删除</el-button>
            <el-button v-else type="success" size="small" :loading="batchPaying" @click="batchPaid">一键已购</el-button>
            <el-button link type="primary" size="small" @click="clearSelection">取消勾选</el-button>
          </div>

          <el-table ref="tableRef" :data="list" v-loading="loading" stripe style="width: 100%" empty-text="购物车空空的，上面记一笔吧" :row-class-name="rowCls" @selection-change="onSelectionChange" @select="onRowSelect">
            <el-table-column type="selection" width="42" align="center" :selectable="checkSelectable" />
            <el-table-column prop="category" label="分类" width="90" show-overflow-tooltip />
            <el-table-column prop="item_name" label="物品" min-width="130" show-overflow-tooltip />
            <el-table-column prop="platform" label="平台" width="80" show-overflow-tooltip />
            <el-table-column label="数量" width="56" align="center">
              <template #default="{ row }">×{{ row.quantity }}</template>
            </el-table-column>
            <el-table-column prop="spec" label="选择" width="90" show-overflow-tooltip />
            <el-table-column label="价格" width="90" align="right">
              <template #default="{ row }">¥{{ fmtMoney(row.price) }}</template>
            </el-table-column>
            <el-table-column label="实付" width="90" align="right">
              <template #default="{ row }">
                <span v-if="row.paid_price !== null && row.paid_price !== undefined">¥{{ fmtMoney(row.paid_price) }}</span>
                <span v-else class="muted">—</span>
              </template>
            </el-table-column>
            <el-table-column label="状态" width="90" align="center">
              <template #default="{ row }">
                <el-tag :type="statusType(row.status)" size="small">{{ row.status }}</el-tag>
              </template>
            </el-table-column>
            <el-table-column label="操作" width="130" fixed="right">
              <template #default="{ row }">
                <el-button v-if="row.status !== '已购买'" link type="success" @click="markPaid(row)">已购</el-button>
                <el-button link type="primary" @click="startEdit(row)">编辑</el-button>
                <el-popconfirm title="删掉这条？" @confirm="removeItem(row)">
                  <template #reference><el-button link type="danger">删除</el-button></template>
                </el-popconfirm>
              </template>
            </el-table-column>
          </el-table>
        </div>
      </el-col>
    </el-row>

    <!-- 汇总：独占一行，横铺四格 -->
    <div class="card-box">
      <div class="card-header"><h3>当前筛选汇总</h3><span class="count-tip">共 {{ summary.count }} 件</span></div>
      <div class="stat-row">
        <div class="stat-chip">
          <span class="chip-value">{{ summary.count }}</span>
          <span class="chip-label">条目数</span>
        </div>
        <div class="stat-chip">
          <span class="chip-value">¥{{ fmtMoney(summary.total) }}</span>
          <span class="chip-label">标价合计</span>
        </div>
        <div class="stat-chip money">
          <span class="chip-value">¥{{ fmtMoney(summary.paid) }}</span>
          <span class="chip-label">已购实付</span>
        </div>
        <div class="stat-chip warm">
          <span class="chip-value">¥{{ fmtMoney(summary.pending) }}</span>
          <span class="chip-label">待购预算</span>
        </div>
      </div>
      <div class="rule-note">
        <p>· 购物车是每个人自己的小账本，只有你能看到，家里其他账号看不到。</p>
        <p>· 点「已购」会按标价记实付、日期记今天，之后可在编辑里改成实际金额。</p>
        <p>· 导出 Excel 会带上当前筛选条件与排序，导出前先筛好范围。</p>
      </div>
    </div>

    <!-- 编辑弹窗：补齐模板里的「购买后」字段 -->
    <el-dialog v-model="editDialog" title="编辑购物车条目" width="440">
      <el-form :model="editForm" label-width="90px">
        <el-form-item label="分类">
          <el-select v-model="editForm.category" filterable allow-create clearable style="width: 100%">
            <el-option v-for="c in CATEGORY_PRESETS" :key="c" :label="c" :value="c" />
          </el-select>
        </el-form-item>
        <el-form-item label="物品" required>
          <el-input v-model="editForm.item_name" maxlength="100" />
        </el-form-item>
        <el-form-item label="平台">
          <el-select v-model="editForm.platform" filterable allow-create clearable style="width: 100%">
            <el-option v-for="p in PLATFORM_PRESETS" :key="p" :label="p" :value="p" />
          </el-select>
        </el-form-item>
        <el-form-item label="购买数量">
          <el-input-number v-model="editForm.quantity" :min="1" :max="999" style="width: 100%" />
        </el-form-item>
        <el-form-item label="购买选择">
          <el-input v-model="editForm.spec" maxlength="50" placeholder="颜色 / 规格 / 尺寸" />
        </el-form-item>
        <el-form-item label="价格">
          <el-input-number v-model="editForm.price" :min="0" :precision="2" style="width: 100%" />
        </el-form-item>
        <el-form-item label="购买状态">
          <el-radio-group v-model="editForm.status">
            <el-radio v-for="s in STATUS_LIST" :key="s" :value="s">{{ s }}</el-radio>
          </el-radio-group>
        </el-form-item>
        <el-form-item v-if="editForm.status === '已购买'" label="实付价格">
          <el-input-number v-model="editForm.paid_price" :min="0" :precision="2" style="width: 100%" />
        </el-form-item>
        <el-form-item v-if="editForm.status === '已购买'" label="购买时间">
          <el-date-picker v-model="editForm.purchase_time" type="date" value-format="YYYY-MM-DD" style="width: 100%" />
        </el-form-item>
        <el-form-item label="备注">
          <el-input v-model="editForm.note" maxlength="100" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="editDialog = false">取消</el-button>
        <el-button type="primary" :loading="saving" @click="saveEdit">保存</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { reactive, ref, computed, onMounted, watch } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Refresh, ShoppingCart, Check, Finished } from '@element-plus/icons-vue'
import { cart } from '@/api'

const CATEGORY_PRESETS = ['生活用品', '数码产品', '数码配件', '电子配件', '食品零食', '服装', '家电', '家具家居', '床上用品', '美妆', '宠物用品', '虚拟物品', '其他']
const PLATFORM_PRESETS = ['拼多多', '淘宝', '京东', '抖音', '微信', '线下', '其他']
const STATUS_LIST = ['待购买', '已购买', '取消']

const list = ref([])
const options = ref({ category: [], platform: [] })
const summary = ref({ count: 0, total: 0, paid: 0, pending: 0 })
const loading = ref(false)
const saving = ref(false)
const exporting = ref(false)
const editId = ref(null)
const editDialog = ref(false)

// 多选汇总：勾选一部分商品，实时算这批需要多少钱（标价 × 数量）
const tableRef = ref(null)
const selectedRows = ref([])
const selectedTotal = computed(() =>
  selectedRows.value.reduce((sum, r) => sum + (Number(r.price) || 0) * (Number(r.quantity) || 1), 0)
)
// 多选锁（隐藏式换场）：勾第一件后隐藏异类行；表格 data 不动，避免 selection 被重算清掉
const focusPaid = ref(null) // null=不锁；true=只显示已购买；false=只显示未购买
const checkSelectable = (row) => focusPaid.value === null || (row.status === '已购买') === focusPaid.value
const rowCls = ({ row }) => (focusPaid.value !== null && (row.status === '已购买') !== focusPaid.value ? 'fh-row-hidden' : '')
// 用户手动勾选第一件时设锁（程序化勾选不触发 select 事件，不会误设）
const onRowSelect = (selection, row) => {
  const checked = selection.some((r) => r.id === row.id)
  if (checked && focusPaid.value === null && selectedRows.value.length === 0) {
    focusPaid.value = row.status === '已购买'
    ElMessage.info(focusPaid.value ? '已锁定为「已购买」商品，取消勾选后恢复全部' : '已锁定为「未购买」商品，取消勾选后恢复全部')
  }
}
const onSelectionChange = (rows) => {
  selectedRows.value = rows
  if (!rows.length) focusPaid.value = null
}
const clearSelection = () => { tableRef.value?.clearSelection() }
// 勾选的全部是已购商品 → 按钮从「一键已购」切换为「一键删除」
const allSelectedPaid = computed(() =>
  selectedRows.value.length > 0 && selectedRows.value.every((r) => r.status === '已购买')
)

const form = reactive({ category: '', item_name: '', platform: '', quantity: 1, spec: '', price: 0, note: '' })
// 筛选：Excel 式对勾多选，空数组 = 不筛（全显）；云端记忆，换设备也跟随
const filters = reactive({ keyword: '', category: [], platform: [], status: [], sort: '' })
const filtersRestored = ref(false)

const clearFilters = () => {
  Object.assign(filters, { keyword: '', category: [], platform: [], status: [], sort: '' })
  loadAll()
}

// 筛选变更自动存云端（防抖 1s；进入页面恢复的第一次赋值不触发）
let saveTimer
watch(filters, () => {
  if (!filtersRestored.value) return
  clearTimeout(saveTimer)
  saveTimer = setTimeout(() => {
    cart.saveFilters({
      keyword: filters.keyword,
      category: [...filters.category],
      platform: [...filters.platform],
      status: [...filters.status],
      sort: filters.sort
    }).catch(() => {})
  }, 1000)
}, { deep: true })

// 筛选行标题旁的小提示
const filterSavedTip = ref(false)
watch(filters, () => {
  if (!filtersRestored.value) return
  filterSavedTip.value = true
  setTimeout(() => { filterSavedTip.value = false }, 1500)
}, { deep: true })
const editForm = reactive({ id: null, category: '', item_name: '', platform: '', quantity: 1, spec: '', price: 0, status: '待购买', paid_price: 0, purchase_time: '', note: '' })

const fmtMoney = (n) => (Math.round((Number(n) || 0) * 100) / 100).toFixed(2)
const statusType = (s) => (s === '已购买' ? 'success' : s === '取消' ? 'info' : 'warning')

const filterParams = () => {
  const p = {}
  for (const [k, v] of Object.entries(filters)) {
    if (Array.isArray(v)) { if (v.length) p[k] = v.join(',') }
    else if (v) p[k] = v
  }
  return p
}

const loadAll = async () => {
  loading.value = true
  try {
    const { data } = await cart.list(filterParams())
    list.value = data.list || []
    options.value = data.filterOptions || { category: [], platform: [] }
    summary.value = data.summary || summary.value
    // 数据刷新后旧勾选可能失效，清空避免合计算到不存在的行
    selectedRows.value = []
    focusPaid.value = null
    tableRef.value?.clearSelection()
  } finally {
    loading.value = false
  }
}

let searchTimer
const debouncedLoad = () => { clearTimeout(searchTimer); searchTimer = setTimeout(loadAll, 300) }

function resetForm() {
  editId.value = null
  Object.assign(form, { category: '', item_name: '', platform: '', quantity: 1, spec: '', price: 0, note: '' })
}

const submitItem = async () => {
  if (!form.item_name.trim()) return ElMessage.warning('先写上想买的东西呀')
  saving.value = true
  try {
    await cart.create({ ...form, item_name: form.item_name.trim() })
    ElMessage.success(`「${form.item_name.trim()}」已放进购物车`)
    const keep = { category: form.category, platform: form.platform, spec: form.spec }
    resetForm()
    // 连着记同一类东西时，分类/平台/规格保留
    Object.assign(form, keep)
    await loadAll()
  } catch (e) {
    ElMessage.error(e?.response?.data?.message || '添加失败')
  } finally {
    saving.value = false
  }
}

function startEdit(row) {
  Object.assign(editForm, {
    id: row.id,
    category: row.category || '',
    item_name: row.item_name,
    platform: row.platform || '',
    quantity: row.quantity,
    spec: row.spec || '',
    price: Number(row.price) || 0,
    status: row.status,
    paid_price: row.paid_price === null ? 0 : Number(row.paid_price),
    purchase_time: row.purchase_time || '',
    note: row.note || ''
  })
  editDialog.value = true
}

const saveEdit = async () => {
  if (!editForm.item_name.trim()) return ElMessage.warning('物品名称不能为空')
  saving.value = true
  try {
    await cart.update(editForm.id, { ...editForm, item_name: editForm.item_name.trim() })
    ElMessage.success('已保存')
    editDialog.value = false
    await loadAll()
  } catch (e) {
    ElMessage.error(e?.response?.data?.message || '保存失败')
  } finally {
    saving.value = false
  }
}

// 一键删除：勾选的全部是已购商品时，批量清理这些记录（不可恢复）
const batchRemoving = ref(false)
const batchRemove = async () => {
  const targets = selectedRows.value.filter((r) => r.status === '已购买')
  if (!targets.length) return ElMessage.info('没有已购商品可删除')
  try {
    await ElMessageBox.confirm(
      `将永久删除已选的 ${targets.length} 件已购商品记录，删除后不可恢复。确定吗？`,
      '一键删除',
      { confirmButtonText: '删除', cancelButtonText: '再想想', type: 'warning' }
    )
  } catch { return }
  batchRemoving.value = true
  try {
    const results = await Promise.allSettled(targets.map((r) => cart.remove(r.id)))
    const ok = results.filter((x) => x.status === 'fulfilled').length
    const fail = results.length - ok
    if (ok) ElMessage.success(`已删除 ${ok} 条已购记录`)
    if (fail) ElMessage.warning(`${fail} 条删除失败，请重试`)
    await loadAll()
  } finally {
    batchRemoving.value = false
  }
}

// 快捷「已购」：实付=标价、时间=今天，之后可在编辑里改
const markPaid = async (row) => {
  const today = new Date()
  const d = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`
  try {
    await cart.update(row.id, {
      category: row.category, item_name: row.item_name, platform: row.platform,
      quantity: row.quantity, spec: row.spec, price: row.price,
      status: '已购买', paid_price: Number(row.price) || 0, purchase_time: d, note: row.note
    })
    ElMessage.success('已标记购买，实付按标价记录')
    await loadAll()
  } catch (e) {
    ElMessage.error(e?.response?.data?.message || '操作失败')
  }
}

// 一键已购：把勾选的商品批量标记为已购买（实付=标价、时间=今天），已购买的不重复处理
const batchPaying = ref(false)
const batchPaid = async () => {
  const targets = selectedRows.value.filter((r) => r.status !== '已购买')
  if (!targets.length) return ElMessage.info('勾选的商品都已购买过了')
  const skipped = selectedRows.value.length - targets.length
  try {
    await ElMessageBox.confirm(
      `将把已选的 ${targets.length} 件商品标记为已购买${skipped ? `（${skipped} 件已是购买状态，会跳过）` : ''}，实付按标价记录。确定吗？`,
      '一键已购',
      { confirmButtonText: '确定', cancelButtonText: '再想想', type: 'warning' }
    )
  } catch { return }
  const today = new Date()
  const d = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`
  batchPaying.value = true
  try {
    const results = await Promise.allSettled(targets.map((r) => cart.update(r.id, {
      category: r.category, item_name: r.item_name, platform: r.platform,
      quantity: r.quantity, spec: r.spec, price: r.price,
      status: '已购买', paid_price: Number(r.price) || 0, purchase_time: d, note: r.note
    })))
    const ok = results.filter((x) => x.status === 'fulfilled').length
    const fail = results.length - ok
    if (ok) ElMessage.success(`已把 ${ok} 件商品标记为已购买`)
    if (fail) ElMessage.warning(`${fail} 件标记失败，请重试`)
    await loadAll()
  } finally {
    batchPaying.value = false
  }
}

const removeItem = async (row) => {
  try {
    await cart.remove(row.id)
    ElMessage.success('已删除')
    if (editId.value === row.id) resetForm()
    await loadAll()
  } catch (e) {
    ElMessage.error(e?.response?.data?.message || '删除失败')
  }
}

const handleExport = async () => {
  exporting.value = true
  try {
    // axios 拦截器对 blob 响应已直接返回 Blob 本体（不是响应对象）
    const blob = await cart.export(filterParams())
    if (!(blob instanceof Blob)) {
      ElMessage.error('导出失败')
      return
    }
    const url = window.URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `我的购物车.xlsx`
    a.click()
    window.URL.revokeObjectURL(url)
    ElMessage.success('已导出')
  } catch (e) {
    ElMessage.error('导出失败')
  } finally {
    exporting.value = false
  }
}

onMounted(async () => {
  // 先取回云端记忆的筛选，再查数据（保证首次查询就用上次的筛选范围）
  try {
    const res = await cart.getFilters()
    const saved = res.data || {}
    Object.assign(filters, {
      keyword: saved.keyword || '',
      category: Array.isArray(saved.category) ? saved.category : [],
      platform: Array.isArray(saved.platform) ? saved.platform : [],
      status: Array.isArray(saved.status) ? saved.status : [],
      sort: saved.sort || ''
    })
  } catch { /* 取不到就用默认筛选 */ }
  filtersRestored.value = true
  await loadAll()
})
</script>

<style lang="scss" scoped>
.cart-form {
  .el-form-item { margin-bottom: 8px; margin-right: 12px; }
}

.filter-row {
  display: flex;
  flex-wrap: wrap;
  gap: var(--sp-2);
  margin-bottom: var(--sp-3);
  .filter-item { width: 130px; }
  .filter-item.kw { flex: 1; min-width: 160px; }
}

.main-grid { margin-top: var(--sp-4); }

/* 多选锁：与勾选状态不同类的行整体隐藏（表格数据不动，仅视觉换场） */
:deep(.fh-row-hidden) {
  display: none;
}

.selected-bar {  display: flex;
  align-items: center;
  gap: 8px;
  background: var(--primary-soft);
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  padding: 8px 12px;
  margin-bottom: var(--sp-2);
  font-size: 13px;
  color: var(--text-1);
  .el-icon { color: var(--primary); }
  b { color: var(--primary); }
  .sel-money { font-size: 16px; }
  .sel-note { font-size: 12px; color: var(--text-3); }
}

.muted { color: var(--text-3); }
.count-tip { font-size: 13px; color: var(--text-3); }
.filter-tip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  .el-icon { color: var(--success); }
  &.saved { color: var(--success); }
}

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
    font-size: 20px;
    font-weight: 700;
    color: var(--primary);
  }
  .chip-label { font-size: 12px; color: var(--text-2); }
  &.warm { background: var(--accent-soft); .chip-value { color: var(--accent-warm); } }
  &.money { background: var(--bg-subtle); .chip-value { color: var(--success); } }
}

.rule-note {
  border-top: 1px solid var(--border);
  margin-top: var(--sp-3);
  padding-top: var(--sp-3);
  p { font-size: 12px; color: var(--text-3); line-height: 1.9; margin: 0; }
}

@media (max-width: 760px) {
  .stat-row { grid-template-columns: repeat(2, 1fr); }
}
</style>
