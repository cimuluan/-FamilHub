<template>
  <!-- 整页支持从电脑拖入文件上传：拖入时显示遮罩，放下后询问上传位置 -->
  <div
    class="page-container"
    @dragenter.prevent="onDragEnter"
    @dragover.prevent
    @dragleave="onDragLeave"
    @drop.prevent="onDropFile"
  >
    <div class="page-header">
      <h2>家庭云盘</h2>
      <div class="header-actions">
        <el-button @click="loadAll"><el-icon><Refresh /></el-icon> 刷新占用</el-button>
        <el-button v-if="userStore.isAdmin" type="warning" plain @click="handleScan">
          <el-icon><RefreshRight /></el-icon> 扫描用户云盘
        </el-button>
      </div>
    </div>

    <el-alert
      v-if="!userStore.isRegular"
      :closable="false"
      type="info"
      show-icon
      class="tip"
      title="私有云盘仅本人可见；家庭云盘对所有非普通账户（正常 / 限制 / 超管）开放。"
    />

    <el-tabs v-model="activeTab" class="cloud-tabs" @tab-change="onTabChange">
      <!-- ===================== 我的私有云盘 ===================== -->
      <el-tab-pane label="我的私有云盘" name="private">
        <div class="usage-card">
          <div class="usage-row">
            <span>已用空间</span>
            <span class="usage-num">{{ formatSize(usage.private?.size || 0) }} / {{ usage.quotaGb }} GB</span>
          </div>
          <el-progress :percentage="pct(usage.private?.size)" :stroke-width="14" :color="barColor(usage.private?.size)" />
          <div class="usage-sub">共 {{ usage.private?.count || 0 }} 个文件 · 仅你自己可访问</div>
        </div>

        <!-- 视图切换：文件视图 / 影视视图 / 隐私影视（密码锁） -->
        <div class="view-switch">
          <el-radio-group :model-value="privateView" size="small" @change="switchPrivateView">
            <el-radio-button value="files">文件视图</el-radio-button>
            <el-radio-button value="media">
              <el-icon><Film /></el-icon> 影视（自动分集）
            </el-radio-button>
            <el-radio-button value="privacy">
              <el-icon><Lock /></el-icon> 隐私云盘
            </el-radio-button>
          </el-radio-group>
        </div>

        <template v-if="privateView === 'files'">
        <!-- 面包屑导航 -->
        <div class="breadcrumb-bar">
          <el-breadcrumb separator="/">
            <el-breadcrumb-item
              v-for="(crumb, idx) in privateFolderStack"
              :key="idx"
              @click="navigateTo('private', idx)"
            >
              <span :class="{ 'crumb-link': idx < privateFolderStack.length - 1 }">{{ crumb.name }}</span>
            </el-breadcrumb-item>
          </el-breadcrumb>
        </div>

        <div class="upload-bar">
          <el-upload
            :action="privateAction"
            :headers="headers"
            :data="{ folder_id: currentFolderId('private') || '' }"
            name="files"
            :show-file-list="false"
            multiple
            :on-success="onSuccess"
            :on-error="onError"
            :before-upload="beforeUpload"
            :on-progress="onUploadProgress"
            :http-request="queuedUploadRequest"
          >
            <el-button type="primary"><el-icon><Upload /></el-icon> 上传到当前目录</el-button>
          </el-upload>
          <el-button @click="openFolderDialog('private')"><el-icon><FolderAdd /></el-icon> 新建文件夹</el-button>
          <el-button :type="selMode ? 'warning' : ''" plain @click="toggleSelMode">
            <el-icon><Rank /></el-icon> {{ selMode ? '退出批量' : '批量管理' }}
          </el-button>
          <span class="upload-hint">支持图片/视频/文档等，不限大小</span>
        </div>

        <!-- 批量管理工具条 -->
        <div v-if="selMode" class="batch-bar">
          <el-checkbox :model-value="selAllFiles" :indeterminate="selIds.length > 0 && !selAllFiles" @change="toggleSelAll">
            全选本页文件（{{ privateFiles.length }}）
          </el-checkbox>
          <span class="batch-count">已选 {{ selIds.length }} 个</span>
          <el-button size="small" type="primary" plain :disabled="!selIds.length" @click="openBatchMove">
            <el-icon><Rank /></el-icon> 移动到…
          </el-button>
          <el-button size="small" type="success" plain :disabled="!selVideoIds.length" @click="openColDialog">
            <el-icon><Film /></el-icon> 收进合集…
          </el-button>
          <span class="batch-hint">勾选后可批量移动目录，或把视频收进影视合集（新建/加入已有合集）</span>
        </div>

        <div v-loading="privateLoading" class="file-grid">
          <!-- 文件夹卡片 -->
          <div v-for="f in privateFolders" :key="'folder-' + f.id" class="file-card folder-card" @click="enterFolder('private', f)">
            <div class="card-thumb folder-thumb">
              <el-icon size="48" color="var(--accent-warm)"><Folder /></el-icon>
            </div>
            <div class="card-info">
              <div class="card-name" :title="f.name">{{ f.name }}</div>
            </div>
            <div class="card-actions">
              <el-button text type="danger" title="删除文件夹" @click.stop="handleDeleteFolder(f)"><el-icon><Delete /></el-icon></el-button>
            </div>
          </div>

          <!-- 文件卡片 -->
          <div
            v-for="f in privateFiles"
            :key="'file-' + f.id"
            class="file-card"
            :class="{ 'sel-active': selMode && selIds.includes(f.id) }"
            @click="onFileCardClick($event, f)"
          >
            <!-- 缩略图区：点击行为统一交给卡片根节点（批量模式=勾选，否则=预览） -->
            <div class="card-thumb">
              <!-- 批量管理的勾选框 -->
              <div v-if="selMode" class="sel-check" @click.stop>
                <el-checkbox :model-value="selIds.includes(f.id)" @change="toggleSel(f.id)" />
              </div>
              <img v-if="fileType(f.file_name) === 'image' && f.has_thumb" :src="thumbUrl(f)" loading="lazy" @error="f.has_thumb = 0" />
              <img v-else-if="fileType(f.file_name) === 'image'" :src="previewUrl(f)" loading="lazy" @load="onCardImgLoad(f, $event)" />
              <template v-else-if="fileType(f.file_name) === 'video'">
                <CloudVideoThumb :file="f" />
                <div class="play-overlay"><el-icon size="36"><VideoPlay /></el-icon></div>
              </template>
              <div v-else class="file-icon-box">
                <el-icon size="40" color="var(--text-3)"><Document /></el-icon>
                <span class="ext-badge">{{ extName(f.file_name) }}</span>
              </div>
            </div>
            <div class="card-info">
              <div class="card-name" :title="f.file_name">{{ f.file_name }}</div>
              <div class="card-meta">{{ formatSize(f.file_size) }} · {{ f.uploader_name }}</div>
            </div>
            <div class="card-actions">
              <el-button text type="primary" title="下载" @click="handleDownload(f)"><el-icon><Download /></el-icon></el-button>
              <el-button text title="重命名" @click="openRenameDialog(f)"><el-icon><EditPen /></el-icon></el-button>
              <el-button text type="warning" title="移动到" @click="openMoveDialog(f)"><el-icon><Rank /></el-icon></el-button>
              <el-button text type="danger" title="删除" @click="handleDelete(f)"><el-icon><Delete /></el-icon></el-button>
            </div>
          </div>
          <el-empty v-if="!privateLoading && privateFiles.length === 0 && privateFolders.length === 0" description="还没有文件，上传点东西吧" />
        </div>
        </template>

        <!-- ===================== 影视视图 ===================== -->
        <template v-else-if="privateView === 'media'">
          <div class="media-toolbar">
            <span class="mt-label">扫描范围</span>
            <el-select
              v-model="mediaScopeFolderId"
              placeholder="选择目录"
              clearable
              style="width: 280px"
              @change="loadMedia"
            >
              <el-option label="整个私有云盘（含所有子文件夹）" value="" />
              <el-option v-for="opt in mediaFolderOptions" :key="opt.id" :label="opt.path" :value="String(opt.id)" />
            </el-select>
            <el-button @click="loadMedia" :loading="mediaLoading"><el-icon><Refresh /></el-icon> 重新扫描</el-button>
            <el-tooltip content="上传/删除后自动刷新影视库，并每 15 秒检测一次新视频" placement="bottom">
              <span class="mt-sync">
                自动同步
                <el-switch v-model="mediaAutoSync" size="small" @change="onMediaAutoSyncChange" />
              </span>
            </el-tooltip>
            <span v-if="mediaData.stats.videos !== undefined" class="mt-stats">
              视频 {{ mediaData.stats.videos }} 个 · 归并为 {{ mediaData.stats.groups }} 部作品<template v-if="mediaData.stats.auto_numbered"> · {{ mediaData.stats.auto_numbered }} 个无集号文件已自动续号</template>
            </span>
          </div>
          <div class="mt-hint">按文件名自动识别作品名 / 季 / 集（支持阿拉伯数字与中文数字），递归遍历所选目录下的全部子文件夹；仅处理视频格式，字幕、图片、文档已忽略。没有集号的单集影片会自成一个作品，改名成同名后会自动并入该作品。</div>

          <div v-loading="mediaLoading" class="media-grid">
            <div v-for="g in mediaData.groups" :key="g.key" class="series-card" @click="openPlayer(g)">
              <div class="series-poster">
                <!-- 封面取第 1 集：有缓存用缓存，没有就滚动到可见时抓一帧（2 秒处）并回传服务端 -->
                <CloudVideoThumb v-if="g.episodes[0]" :file="posterFile(g)" />
                <span class="series-count">{{ g.count }} 集</span>
                <!-- 点击整张卡片即进入播放页，自动从记忆点续播 -->
                <span class="series-play"><el-icon size="22"><VideoPlay /></el-icon></span>
                <span v-if="progressMap[g.key]" class="series-resume">
                  看到第 {{ progressMap[g.key].episode_no || '?' }} 集
                </span>
              </div>
              <div class="series-info">
                <div class="series-title" :title="g.title">{{ g.title }}</div>
                <div class="series-meta">
                  <el-tag size="small" effect="plain">第 {{ g.season }} 季</el-tag>
                  <span v-if="g.numbered">EP{{ g.episode_from }}–{{ g.episode_to }}</span>
                  <el-tag v-else size="small" type="info" effect="plain">未编号 · 自动排序</el-tag>
                </div>
                <div class="series-sub">
                  {{ formatSize(g.total_size) }}<template v-if="g.folders.length"> · {{ g.folders.join(' / ') }}</template>
                </div>
                <div class="series-foot">
                  <el-tag v-if="g.missing.length" size="small" type="warning" effect="plain">缺 {{ g.missing.length }} 集</el-tag>
                  <el-button class="sd-pick" size="small" plain @click.stop="openSeries(g)">
                    <el-icon><List /></el-icon> 选集
                  </el-button>
                  <el-button
                    class="sd-dl"
                    size="small" type="primary" plain
                    :loading="zippingKey === g.key"
                    title="打包下载整个合集"
                    @click.stop="downloadSeries(g)"
                  >
                    <el-icon><Download /></el-icon> 下载
                  </el-button>
                  <el-dropdown trigger="click" @command="(cmd) => onSeriesCmd(cmd, g)">
                    <el-button class="sd-more" size="small" text title="更多操作" @click.stop>
                      <el-icon><MoreFilled /></el-icon>
                    </el-button>
                    <template #dropdown>
                      <el-dropdown-menu>
                        <el-dropdown-item command="rename">重命名合集</el-dropdown-item>
                        <el-dropdown-item command="episodes">管理分集</el-dropdown-item>
                      </el-dropdown-menu>
                    </template>
                  </el-dropdown>
                </div>
              </div>
            </div>
            <el-empty v-if="!mediaLoading && !mediaData.groups.length" description="该目录下没有视频文件" />
          </div>
        </template>

        <!-- ===================== 隐私云盘视图 ===================== -->
        <template v-else>
          <div class="media-toolbar privacy-toolbar">
            <el-tag type="danger" effect="dark" size="small"><el-icon><Lock /></el-icon> 隐私空间</el-tag>
            <el-radio-group v-model="privacyTab" size="small" style="margin-left: 10px" @change="switchPrivacyTab">
              <el-radio-button value="files">文件</el-radio-button>
              <el-radio-button value="media">
                <el-icon><Film /></el-icon> 影视（自动分集）
              </el-radio-button>
            </el-radio-group>
            <span class="mt-stats" v-if="privacyTab === 'media' && privacyData.stats.groups !== undefined">
              视频 {{ privacyData.stats.videos }} 个 · {{ privacyData.stats.groups }} 部作品
            </span>
            <span class="flex-sp"></span>
            <el-button type="primary" plain @click="openImportDialog"><el-icon><Download /></el-icon> 从云盘导入</el-button>
            <el-button :type="privacyBatch ? 'warning' : ''" plain @click="togglePrivacyBatch">
              <el-icon><Rank /></el-icon> {{ privacyBatch ? '退出批量' : '批量管理' }}
            </el-button>
            <el-upload
              v-if="privacyTab === 'files'"
              :action="privateAction"
              :headers="privacyUploadHeaders"
              :data="{ privacy: '1', folder_id: currentPrivacyFolderId || '' }"
              name="files"
              :show-file-list="false"
              multiple
              :on-success="onPrivacyUploadSuccess"
              :on-error="onError"
              :before-upload="beforeUpload"
              :on-progress="onUploadProgress"
              :http-request="queuedUploadRequest"
            >
              <el-button plain><el-icon><Upload /></el-icon> 上传到当前目录</el-button>
            </el-upload>
            <el-button @click="openFolderDialog('privacy')"><el-icon><FolderAdd /></el-icon> 新建文件夹</el-button>
            <el-button @click="lockPrivacy"><el-icon><SwitchButton /></el-icon> 锁定</el-button>
          </div>
          <div class="mt-hint">隐私云盘和普通云盘用法一致（文件夹 / 上传下载 / 批量管理），但这里的文件不会出现在普通云盘和影视库里；解锁 24 小时后自动上锁，重开网站 / App 或点「锁定」也会立即上锁（密码在个人中心可修改）。</div>

          <!-- ===== 隐私云盘 · 文件视图 ===== -->
          <template v-if="privacyTab === 'files'">
            <div class="breadcrumb-bar">
              <el-breadcrumb separator="/">
                <el-breadcrumb-item
                  v-for="(crumb, idx) in privacyFolderStack"
                  :key="idx"
                  @click="navigatePrivacy(idx)"
                >
                  <span :class="{ 'crumb-link': idx < privacyFolderStack.length - 1 }">{{ crumb.name }}</span>
                </el-breadcrumb-item>
              </el-breadcrumb>
            </div>

            <div v-if="privacyBatch" class="batch-bar">
              <el-checkbox :model-value="privacySelAllFiles" :indeterminate="privacySelFiles.length > 0 && !privacySelAllFiles" @change="togglePrivacySelAllFiles">
                全选本页文件（{{ privacyAllFiles.length }}）
              </el-checkbox>
              <span class="batch-count">已选 {{ privacySelFiles.length }} 个</span>
              <el-button size="small" type="warning" plain :disabled="!privacySelFiles.length" @click="exportPrivacySelection">
                <el-icon><FolderChecked /></el-icon> 导出到云盘
              </el-button>
              <el-button size="small" type="primary" plain :disabled="!privacySelFiles.length" @click="openPrivacyBatchMove">
                <el-icon><Rank /></el-icon> 移动到…
              </el-button>
            </div>

            <div v-loading="privacyLoading" class="file-grid">
              <!-- 文件夹卡片 -->
              <div v-for="fd in privacyFolders" :key="'pfolder-' + fd.id" class="file-card folder-card" @click="enterPrivacyFolder(fd)">
                <div class="card-thumb folder-thumb">
                  <el-icon size="48" color="var(--accent-warm)"><Folder /></el-icon>
                </div>
                <div class="card-info">
                  <div class="card-name" :title="fd.name">{{ fd.name }}</div>
                </div>
                <div class="card-actions">
                  <el-button text type="danger" title="删除文件夹" @click.stop="handleDeleteFolder(fd)"><el-icon><Delete /></el-icon></el-button>
                </div>
              </div>

              <!-- 文件卡片（视频 / 图片 / 文档都按普通云盘的方式展示） -->
              <div
                v-for="f in privacyAllFiles"
                :key="'pfile-' + f.id"
                class="file-card"
                :class="{ 'sel-active': privacyBatch && privacySelFiles.includes(f.id) }"
                @click="privacyBatch ? togglePrivacyFile(f.id) : handlePreview(f)"
              >
                <div class="card-thumb">
                  <div v-if="privacyBatch" class="sel-check" @click.stop>
                    <el-checkbox :model-value="privacySelFiles.includes(f.id)" @change="togglePrivacyFile(f.id)" />
                  </div>
                  <img v-if="fileType(f.file_name) === 'image' && f.has_thumb" :src="thumbUrl(f)" loading="lazy" @error="f.has_thumb = 0" />
                  <img v-else-if="fileType(f.file_name) === 'image'" :src="previewUrl(f)" loading="lazy" @load="onCardImgLoad(f, $event)" />
                  <template v-else-if="fileType(f.file_name) === 'video'">
                    <CloudVideoThumb :file="f" :ptoken="ptoken" />
                    <div class="play-overlay"><el-icon size="36"><VideoPlay /></el-icon></div>
                  </template>
                  <div v-else class="file-icon-box">
                    <el-icon size="40" color="var(--text-3)"><Document /></el-icon>
                    <span class="ext-badge">{{ extName(f.file_name) }}</span>
                  </div>
                </div>
                <div class="card-info">
                  <div class="card-name" :title="f.file_name">{{ f.file_name }}</div>
                  <div class="card-meta">{{ formatSize(f.file_size) }}</div>
                </div>
                <div class="card-actions">
                  <el-button text type="primary" title="下载" @click="handleDownload(f)"><el-icon><Download /></el-icon></el-button>
                  <el-button text type="warning" title="导出回云盘" @click="exportFiles([f.id])"><el-icon><FolderChecked /></el-icon></el-button>
                  <el-button text title="重命名" @click="openRenameDialog(f)"><el-icon><EditPen /></el-icon></el-button>
                  <el-button text type="warning" title="移动到" @click="openMoveDialog(f)"><el-icon><Rank /></el-icon></el-button>
                  <el-button text type="danger" title="删除" @click="handleDelete(f)"><el-icon><Delete /></el-icon></el-button>
                </div>
              </div>
              <el-empty v-if="!privacyLoading && !privacyAllFiles.length && !privacyFolders.length" description="隐私云盘还是空的，上传或从云盘导入一些文件吧" />
            </div>
          </template>

          <!-- ===== 隐私云盘 · 影视视图（自动扫描分集） ===== -->
          <template v-else>
            <div v-if="privacyBatch" class="batch-bar">
              <el-checkbox :model-value="privacySelAll" :indeterminate="privacySelGroups.length > 0 && !privacySelAll" @change="togglePrivacySelAll">
                全选（{{ privacyData.groups.length }} 部合集）
              </el-checkbox>
              <span class="batch-count">已选 {{ privacySelGroups.length }} 部</span>
              <el-button size="small" type="warning" plain :disabled="!privacySelGroups.length" @click="exportPrivacySelection">
                <el-icon><FolderChecked /></el-icon> 导出到云盘
              </el-button>
            </div>

            <div v-loading="privacyLoading" class="media-grid">
            <div
              v-for="g in privacyData.groups"
              :key="g.key"
              class="series-card"
              :class="{ 'sel-active': privacyBatch && privacySelGroups.includes(g.key) }"
              @click="privacyBatch ? togglePrivacyGroup(g.key) : openPlayer(g)"
            >
              <div class="series-poster">
                <!-- 批量管理的勾选框 -->
                <div v-if="privacyBatch" class="sel-check card-sel" @click.stop>
                  <el-checkbox :model-value="privacySelGroups.includes(g.key)" @change="togglePrivacyGroup(g.key)" />
                </div>
                <CloudVideoThumb v-if="g.episodes[0]" :file="posterFile(g)" :ptoken="ptoken" />
                <span class="series-count">{{ g.count }} 集</span>
                <span class="series-play"><el-icon size="22"><VideoPlay /></el-icon></span>
                <span v-if="progressMap[g.key]" class="series-resume">
                  看到第 {{ progressMap[g.key].episode_no || '?' }} 集
                </span>
              </div>
              <div class="series-info">
                <div class="series-title" :title="g.title">{{ g.title }}</div>
                <div class="series-meta">
                  <el-tag size="small" effect="plain">第 {{ g.season }} 季</el-tag>
                  <span v-if="g.numbered">EP{{ g.episode_from }}–{{ g.episode_to }}</span>
                  <el-tag v-else size="small" type="info" effect="plain">未编号 · 自动排序</el-tag>
                </div>
                <div class="series-sub">
                  {{ formatSize(g.total_size) }}<template v-if="g.folders.length"> · 原 {{ g.folders.join(' / ') }}</template>
                </div>
                <div class="series-foot">
                  <el-tag v-if="g.missing.length" size="small" type="warning" effect="plain">缺 {{ g.missing.length }} 集</el-tag>
                  <el-button class="sd-pick" size="small" plain @click.stop="openSeries(g)">
                    <el-icon><List /></el-icon> 选集
                  </el-button>
                  <el-button class="sd-dl" size="small" type="primary" plain
                    :loading="zippingKey === g.key" title="打包下载整个合集" @click.stop="downloadSeries(g)">
                    <el-icon><Download /></el-icon> 下载
                  </el-button>
                  <el-button class="sd-dl" size="small" type="warning" plain title="导出回云盘" @click.stop="exportGroup(g)">
                    <el-icon><FolderChecked /></el-icon> 导出
                  </el-button>
                  <el-dropdown trigger="click" @command="(cmd) => onSeriesCmd(cmd, g)">
                    <el-button class="sd-more" size="small" text title="更多操作" @click.stop>
                      <el-icon><MoreFilled /></el-icon>
                    </el-button>
                    <template #dropdown>
                      <el-dropdown-menu>
                        <el-dropdown-item command="rename">重命名合集</el-dropdown-item>
                        <el-dropdown-item command="episodes">管理分集</el-dropdown-item>
                      </el-dropdown-menu>
                    </template>
                  </el-dropdown>
                </div>
              </div>
            </div>
            <el-empty v-if="!privacyLoading && !privacyData.groups.length"
              description="还没有隐私影视，去文件视图上传视频、或从云盘导入吧" />
          </div>
          </template>
        </template>
      </el-tab-pane>

      <!-- ===================== 家庭云盘 ===================== -->
      <el-tab-pane label="家庭云盘" name="family">
        <div class="usage-card">
          <div class="usage-row">
            <span>已用空间</span>
            <span class="usage-num">{{ formatSize(usage.family?.size || 0) }} / {{ usage.familyQuotaGb ?? usage.quotaGb }} GB</span>
          </div>
          <el-progress :percentage="pct(usage.family?.size)" :stroke-width="14" :color="barColor(usage.family?.size)" />
          <div class="usage-sub">共 {{ usage.family?.count || 0 }} 个文件 · 家庭成员均可访问</div>
        </div>

        <!-- 面包屑导航 -->
        <div class="breadcrumb-bar">
          <el-breadcrumb separator="/">
            <el-breadcrumb-item
              v-for="(crumb, idx) in familyFolderStack"
              :key="idx"
              @click="navigateTo('family', idx)"
            >
              <span :class="{ 'crumb-link': idx < familyFolderStack.length - 1 }">{{ crumb.name }}</span>
            </el-breadcrumb-item>
          </el-breadcrumb>
        </div>

        <div class="upload-bar">
          <el-upload
            :action="familyAction"
            :headers="headers"
            :data="{ folder_id: currentFolderId('family') || '' }"
            name="files"
            :show-file-list="false"
            multiple
            :on-success="onSuccess"
            :on-error="onError"
            :before-upload="beforeUpload"
            :on-progress="onUploadProgress"
            :http-request="queuedUploadRequest"
          >
            <el-button type="primary"><el-icon><Upload /></el-icon> 上传到当前目录</el-button>
          </el-upload>
          <el-button @click="openFolderDialog('family')"><el-icon><FolderAdd /></el-icon> 新建文件夹</el-button>
          <span class="upload-hint">支持图片/视频/文档等，不限大小</span>
        </div>

        <div v-loading="familyLoading" class="file-grid">
          <!-- 文件夹卡片 -->
          <div v-for="f in familyFolders" :key="'folder-' + f.id" class="file-card folder-card" @click="enterFolder('family', f)">
            <div class="card-thumb folder-thumb">
              <el-icon size="48" color="var(--accent-warm)"><Folder /></el-icon>
            </div>
            <div class="card-info">
              <div class="card-name" :title="f.name">{{ f.name }}</div>
            </div>
            <div class="card-actions">
              <el-button text type="danger" title="删除文件夹" @click.stop="handleDeleteFolder(f)"><el-icon><Delete /></el-icon></el-button>
            </div>
          </div>

          <!-- 文件卡片 -->
          <div v-for="f in familyFiles" :key="'file-' + f.id" class="file-card">
            <div class="card-thumb" @click="handlePreview(f)">
              <img v-if="fileType(f.file_name) === 'image' && f.has_thumb" :src="thumbUrl(f)" loading="lazy" @error="f.has_thumb = 0" />
              <img v-else-if="fileType(f.file_name) === 'image'" :src="previewUrl(f)" loading="lazy" @load="onCardImgLoad(f, $event)" />
              <template v-else-if="fileType(f.file_name) === 'video'">
                <CloudVideoThumb :file="f" />
                <div class="play-overlay"><el-icon size="36"><VideoPlay /></el-icon></div>
              </template>
              <div v-else class="file-icon-box">
                <el-icon size="40" color="var(--text-3)"><Document /></el-icon>
                <span class="ext-badge">{{ extName(f.file_name) }}</span>
              </div>
            </div>
            <div class="card-info">
              <div class="card-name" :title="f.file_name">{{ f.file_name }}</div>
              <div class="card-meta">{{ formatSize(f.file_size) }} · {{ f.uploader_name }}</div>
            </div>
            <div class="card-actions">
              <el-button text type="primary" title="下载" @click="handleDownload(f)"><el-icon><Download /></el-icon></el-button>
              <el-button
                v-if="userStore.isParent || f.uploader_id === userStore.user?.id"
                text title="重命名" @click="openRenameDialog(f)"
              ><el-icon><EditPen /></el-icon></el-button>
              <el-button
                v-if="userStore.isParent || f.uploader_id === userStore.user?.id"
                text type="warning" title="移动到" @click="openMoveDialog(f)"
              ><el-icon><Rank /></el-icon></el-button>
              <el-button
                v-if="userStore.isParent || f.uploader_id === userStore.user?.id"
                text type="danger" title="删除" @click="handleDelete(f)"
              ><el-icon><Delete /></el-icon></el-button>
            </div>
          </div>
          <el-empty v-if="!familyLoading && familyFiles.length === 0 && familyFolders.length === 0" description="家庭云盘空空如也" />
        </div>

        <!-- 各成员占用（家长 / 管理员可见） -->
        <div v-if="userStore.isParent && usage.drives?.length" class="drives-table">
          <h3>各成员云盘占用（实时扫描）</h3>
          <el-table :data="usage.drives" stripe style="width: 100%">
            <el-table-column label="名称" min-width="120">
              <template #default="{ row }">
                <el-tag :type="row.isFamily ? 'warning' : 'info'" size="small">{{ row.isFamily ? '家庭' : roleLabel(row.role) }}</el-tag>
                {{ row.username }}
              </template>
            </el-table-column>
            <el-table-column label="已用空间" min-width="140">
              <template #default="{ row }">{{ formatSize(row.size) }}</template>
            </el-table-column>
            <el-table-column label="空间配额" min-width="150">
              <template #default="{ row }">
                <span :style="row.usingCustomQuota ? 'color:var(--accent-warm);font-weight:600' : ''">
                  {{ row.quotaGb }} GB{{ row.usingCustomQuota ? '' : '（默认）' }}
                </span>
              </template>
            </el-table-column>
            <el-table-column label="文件数" min-width="90">
              <template #default="{ row }">{{ row.count }}</template>
            </el-table-column>
            <el-table-column label="占比" min-width="160">
              <template #default="{ row }">
                <el-progress :percentage="pct(row.size, (row.quotaGb || 10) * GB)" :stroke-width="10" :show-text="false" />
              </template>
            </el-table-column>
            <el-table-column v-if="userStore.isAdmin" label="操作" width="90">
              <template #default="{ row }">
                <el-button
                  v-if="!row.isFamily"
                  text type="primary" size="small"
                  @click="openQuotaDialog(row)"
                >调空间</el-button>
              </template>
            </el-table-column>
          </el-table>
        </div>
      </el-tab-pane>
    </el-tabs>

    <!-- 传输进度面板（上传 + 下载） -->
    <TransferPanel
      :tasks="transfer.tasks.value"
      :is-busy="transfer.isBusy.value"
      :has-failed="transfer.hasFailed.value"
      :overall-percentage="transfer.overallPercentage.value"
      :uploading-count="transfer.uploadingCount.value"
      :downloading-count="transfer.downloadingCount.value"
      @clear="transfer.clearTasks"
      @cancel="onCancelTask"
    />

    <!-- 预览弹窗 -->
    <el-dialog v-model="previewDialog" :title="previewFile?.file_name" width="800" append-to-body @closed="onPreviewClosed">
      <div class="preview-wrap">
        <img v-if="previewType === 'image'" :src="previewUrl(previewFile)" alt="预览" />
        <div v-else-if="previewType === 'video'" class="video-preview-box">
          <!-- 全站统一播放器：单击 显示/隐藏控制条，双击 暂停/播放，左右滑动快进 -->
          <VideoPlayer
            ref="previewPlayerRef"
            :src="previewUrl(previewFile)"
            :tap-hint="true"
            @ended="onVideoEnded"
          >
            <!-- 自动连播倒计时 -->
            <template #overlay>
              <transition name="seek-fade">
                <div v-if="nextTip.show" class="next-ep-tip">
                  <span class="net-text">{{ nextTip.seconds }} 秒后播放 {{ nextTip.name }}</span>
                  <div class="net-actions">
                    <el-button size="small" type="primary" @click="playNextEpisode">立即播放</el-button>
                    <el-button size="small" @click="clearNextCountdown">取消</el-button>
                  </div>
                </div>
              </transition>
            </template>
          </VideoPlayer>
          <div class="video-preview-actions">
            <template v-if="playQueue.length > 1">
              <el-button :disabled="!previewHasPrev" @click="playPrevEpisode">
                <el-icon><CaretLeft /></el-icon>&nbsp;上一集
              </el-button>
              <el-button :disabled="!previewHasNext" @click="playNextEpisode">
                下一集&nbsp;<el-icon><CaretRight /></el-icon>
              </el-button>
              <span class="vpa-ep">{{ previewProgressText }}</span>
            </template>
            <el-tooltip content="播完等 5 秒自动进入下一集" placement="top">
              <span class="vpa-switch">
                自动连播
                <el-switch v-model="autoPlayNext" size="small" />
              </span>
            </el-tooltip>
            <el-button type="primary" @click="enterVideoFullscreen">
              <el-icon><FullScreen /></el-icon>&nbsp;全屏播放（横屏放大）
            </el-button>
          </div>
        </div>
        <div v-else class="preview-unsupported">
          <el-icon size="60" color="var(--text-3)"><Document /></el-icon>
          <p>此文件类型不支持在线预览，请下载后查看</p>
          <el-button type="primary" @click="handleDownload(previewFile)"><el-icon><Download /></el-icon> 下载文件</el-button>
        </div>
      </div>
    </el-dialog>

    <!-- 新建文件夹弹窗 -->
    <el-dialog v-model="folderDialog" title="新建文件夹" width="400" append-to-body>
      <el-form @submit.prevent="handleCreateFolder">
        <el-form-item label="文件夹名称">
          <el-input v-model="newFolderName" placeholder="请输入文件夹名称" @keyup.enter="handleCreateFolder" autofocus />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="folderDialog = false">取消</el-button>
        <el-button type="primary" :loading="folderLoading" @click="handleCreateFolder">创建</el-button>
      </template>
    </el-dialog>

    <!-- 移动文件弹窗（单个 / 批量共用） -->
    <el-dialog v-model="moveDialog" :title="moveIds.length > 1 ? `移动 ${moveIds.length} 个文件` : '移动到文件夹'" width="400" append-to-body>
      <div class="move-dialog-body">
        <p v-if="moveIds.length > 1" class="move-file-name">已选 {{ moveIds.length }} 个文件，将移动到同一目标文件夹</p>
        <p v-else class="move-file-name">文件：{{ moveFile?.file_name }}</p>
        <el-select v-model="moveTargetId" placeholder="选择目标文件夹" style="width: 100%">
          <el-option label="根目录" :value="0" />
          <el-option
            v-for="f in allFoldersForMove"
            :key="f.id"
            :label="f.displayName"
            :value="f.id"
          />
        </el-select>
      </div>
      <template #footer>
        <el-button @click="moveDialog = false">取消</el-button>
        <el-button type="primary" :loading="moveLoading" @click="handleMove">移动</el-button>
      </template>
    </el-dialog>

    <!-- 收进影视合集：新建合集 / 加入已有合集 -->
    <el-dialog v-model="colDialog" title="收进影视合集" width="440" append-to-body>
      <div class="col-body">
        <p class="move-file-name">已选 {{ selIds.length }} 个文件，其中视频 {{ selVideoIds.length }} 个（合集只收视频）</p>
        <el-radio-group v-model="colMode">
          <el-radio value="new">新建合集</el-radio>
          <el-radio value="join" :disabled="!mediaData.groups.length">
            加入已有合集{{ mediaData.groups.length ? `（${mediaData.groups.length} 部）` : '（暂无）' }}
          </el-radio>
        </el-radio-group>
        <el-input
          v-if="colMode === 'new'"
          v-model="colTitle"
          placeholder="合集名称，如：我的纪录片"
          maxlength="60"
          style="margin-top: 10px"
          @keyup.enter="confirmCollection"
        />
        <el-select v-else v-model="colKey" placeholder="选择要加入的合集" style="width: 100%; margin-top: 10px">
          <el-option v-for="g in mediaData.groups" :key="g.key" :label="`${g.title}（${g.count} 集）`" :value="g.key" />
        </el-select>
        <div class="rename-hint">收进合集后按文件名顺序自动编号（加入已有合集则接着已有集数往后排）；之后可在合集的「更多 → 管理分集」里手动改集号。</div>
      </div>
      <template #footer>
        <el-button @click="colDialog = false">取消</el-button>
        <el-button type="primary" :loading="colLoading" :disabled="!selVideoIds.length" @click="confirmCollection">确定</el-button>
      </template>
    </el-dialog>

    <!-- 管理分集：手动改集号 / 恢复自动 / 移出合集 -->
    <el-dialog v-model="manageDialog" :title="`管理分集 · ${manageGroup?.title || ''}`" width="720" top="6vh" append-to-body>
      <div v-if="manageGroup" class="manage-body">
        <div class="rename-hint" style="margin-bottom: 8px">
          直接修改集号可纠正识别错误（保存后按新集号排序）；「自动」= 恢复文件名识别；「移出」= 退出该合集，重新按文件名自动归类。
        </div>
        <div class="mg-list">
          <div v-for="ep in manageList" :key="ep.id" class="mg-item">
            <el-input-number v-model="ep.episode" :min="1" :max="9999" size="small" controls-position="right" style="width: 110px" />
            <span class="sd-name" :title="ep.file_name">{{ ep.file_name }}</span>
            <span class="sd-size">{{ formatSize(ep.file_size) }}</span>
            <el-button text size="small" type="info" title="恢复文件名自动识别的集号" @click="resetEpisode(ep, 'reset-ep')">自动</el-button>
            <el-button text size="small" type="danger" title="移出该合集，恢复自动归类" @click="resetEpisode(ep, 'reset-all')">移出</el-button>
          </div>
        </div>
      </div>
      <template #footer>
        <el-button @click="manageDialog = false">取消</el-button>
        <el-button type="primary" :loading="manageLoading" @click="saveEpisodes">保存集号</el-button>
      </template>
    </el-dialog>

    <!-- 管理员调整成员云盘空间 -->
    <el-dialog v-model="quotaDialog" title="调整云盘空间" width="420" append-to-body>
      <div class="quota-dialog-body">
        <p class="move-file-name">成员：{{ quotaTarget?.username }}（当前已用 {{ formatSize(quotaTarget?.size || 0) }}）</p>
        <el-input-number
          v-model="quotaInput"
          :min="0.5"
          :max="2048"
          :step="0.5"
          :precision="1"
          controls-position="right"
          style="width: 100%"
        />
        <div class="quota-hint">
          单位：GB，范围 0.5 ~ 2048。
          <el-checkbox v-model="quotaUseDefault" style="margin-left: 6px">跟随全局默认（{{ usage.globalQuotaGb || 10 }} GB）</el-checkbox>
        </div>
      </div>
      <template #footer>
        <el-button @click="quotaDialog = false">取消</el-button>
        <el-button type="primary" :loading="quotaLoading" @click="handleSetQuota">保存</el-button>
      </template>
    </el-dialog>

    <!-- 剧集列表：某一部剧的所有分集，按集数升序 -->
    <el-dialog v-model="seriesDialog" :title="activeSeries?.title || ''" width="760px" top="6vh">
      <div v-if="activeSeries" class="series-dialog">
        <div class="sd-head">
          <el-tag size="small" effect="plain">第 {{ activeSeries.season }} 季</el-tag>
          <span class="sd-head-text">共 {{ activeSeries.count }} 集 · {{ formatSize(activeSeries.total_size) }}</span>
          <el-tag v-if="activeSeries.missing.length" size="small" type="warning" effect="plain">
            缺第 {{ activeSeries.missing.join('、') }} 集
          </el-tag>
          <el-button
            size="small" type="primary" plain
            :loading="zippingKey === activeSeries.key"
            @click="downloadSeries(activeSeries)"
          >
            <el-icon><Download /></el-icon> 下载整部
          </el-button>
        </div>
        <div class="sd-list">
          <div v-for="ep in activeSeries.episodes" :key="ep.id" class="sd-item">
            <span class="ep-num">第 {{ ep.episode }} 集</span>
            <span class="sd-name" :title="ep.file_name">{{ ep.file_name }}</span>
            <el-tag v-if="ep.auto" size="small" type="info" effect="plain" title="文件名里没有集号，由系统按顺序补的编号">自动编号</el-tag>
            <span class="sd-size">{{ formatSize(ep.file_size) }}<template v-if="ep.folder_path"> · {{ ep.folder_path }}</template></span>
            <el-button text type="primary" title="播放" @click="playEpisode(ep)"><el-icon><VideoPlay /></el-icon></el-button>
            <el-button text title="重命名" @click="openRenameDialog(asFile(ep))"><el-icon><EditPen /></el-icon></el-button>
            <el-button text type="info" title="下载" @click="handleDownload(asFile(ep))"><el-icon><Download /></el-icon></el-button>
          </div>
        </div>
      </div>
    </el-dialog>

    <!-- 重命名弹窗 -->
    <el-dialog v-model="renameDialog" title="重命名文件" width="460" append-to-body>
      <div class="rename-body">
        <p class="rename-current">当前：{{ renameTarget?.file_name }}</p>
        <el-input
          v-model="renameInput"
          placeholder="输入新的文件名"
          maxlength="180"
          @keyup.enter="handleRename"
          autofocus
        />
        <div class="rename-hint">
          扩展名 <b>{{ renameExt || '（无）' }}</b> 会自动保留，不用自己输入。
          <template v-if="activeTab === 'private'">改名后影视库会立即按新名字重新分集。</template>
        </div>
      </div>
      <template #footer>
        <el-button @click="renameDialog = false">取消</el-button>
        <el-button type="primary" :loading="renameLoading" @click="handleRename">保存</el-button>
      </template>
    </el-dialog>
    <!-- 隐私密码：首次创建（两次一致）/ 日常解锁 -->
    <el-dialog
      v-model="privacyDialog"
      :title="privacyMode === 'setup' ? '创建隐私空间密码' : '解锁隐私空间'"
      width="400"
      append-to-body
      :close-on-click-modal="false"
      @closed="onPrivacyDialogClosed"
    >
      <el-alert
        v-if="privacyMode === 'setup'"
        type="info" :closable="false" show-icon style="margin-bottom: 14px"
        title="第一次使用，先创建一个 6 位数字密码。之后每次进入隐私影视都需要输入，可在个人中心修改。"
      />
      <el-form label-width="90px" @submit.prevent>
        <el-form-item label="密码">
          <el-input
            v-model="privacyPwd1"
            type="password" inputmode="numeric" maxlength="6" show-password
            placeholder="6 位数字" style="width: 200px"
            @input="privacyPwd1 = privacyPwd1.replace(/\D/g, '')"
            @keyup.enter="$refs.privacyPwd2?.focus?.()"
          />
        </el-form-item>
        <el-form-item v-if="privacyMode === 'setup'" label="确认密码">
          <el-input
            ref="privacyPwd2"
            v-model="privacyPwd2v"
            type="password" inputmode="numeric" maxlength="6" show-password
            placeholder="再输入一次" style="width: 200px"
            @input="privacyPwd2v = privacyPwd2v.replace(/\D/g, '')"
            @keyup.enter="confirmPrivacy"
          />
          <div v-if="privacyPwd2v && privacyPwd1 !== privacyPwd2v" class="pwd-mismatch">两次输入不一致</div>
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="privacyDialog = false">取消</el-button>
        <el-button type="primary" :loading="privacyBusy" @click="confirmPrivacy">
          {{ privacyMode === 'setup' ? '创建并进入' : '解锁' }}
        </el-button>
      </template>
    </el-dialog>

    <!-- 从云盘导入到隐私空间 -->
    <el-dialog v-model="importDialog" title="从云盘导入到隐私空间" width="640" append-to-body :close-on-click-modal="false">
      <el-alert type="warning" :closable="false" show-icon style="margin-bottom: 12px"
        title="导入后这些内容会从普通云盘和影视库中消失，只出现在隐私空间里；导出后回到原位。" />
      <el-tabs v-model="importTab">
        <!-- 影视合集：整组同步导入 -->
        <el-tab-pane :label="`影视合集（${mediaData.groups.length}）`" name="groups">
          <div v-if="mediaData.groups.length" class="import-all-row">
            <el-checkbox :model-value="importGroupsAll" :indeterminate="importGroupsSome" @change="importGroupsAll = $event">
              全选影视合集（{{ mediaData.groups.length }} 部）
            </el-checkbox>
          </div>
          <div v-loading="importLoading" class="import-list">
            <el-checkbox-group v-model="importGroups">
              <div v-for="g in mediaData.groups" :key="g.key" class="import-item">
                <el-checkbox :value="g.key">
                  <span class="ii-title">{{ g.title }}</span>
                  <span class="ii-meta">{{ g.count }} 集 · {{ formatSize(g.total_size) }}</span>
                </el-checkbox>
              </div>
            </el-checkbox-group>
            <el-empty v-if="!mediaData.groups.length" description="普通影视库是空的" :image-size="60" />
          </div>
        </el-tab-pane>
        <!-- 任意文件：视频单独导入也进影视，普通文件进隐私文件区 -->
        <el-tab-pane label="文件和文件夹" name="files">
          <div style="margin-bottom: 8px; display: flex; align-items: center; gap: 12px; flex-wrap: wrap">
            <el-input v-model="importFilter" placeholder="按文件名过滤" clearable size="small" style="width: 240px" />
            <el-checkbox
              v-if="filteredImportIds.length"
              :model-value="importFilesAll"
              :indeterminate="importFilesSome"
              @change="importFilesAll = $event"
            >
              全选（当前过滤结果 {{ filteredImportIds.length }} 个）
            </el-checkbox>
          </div>
          <div class="import-as-col" style="margin-bottom: 8px; display: flex; align-items: center; gap: 10px">
            <el-checkbox v-model="importAsCol">把选中的视频导入为一个合集</el-checkbox>
            <el-input
              v-if="importAsCol"
              v-model="importColTitle"
              placeholder="合集名称，如：我的收藏"
              size="small"
              maxlength="60"
              style="width: 220px"
            />
          </div>
          <div v-loading="importLoading" class="import-list">
            <template v-for="(grp, path) in importFileGroups" :key="path">
              <div class="import-group-path">{{ path || '根目录' }}</div>
              <el-checkbox-group v-model="importFileIds">
                <div v-for="f in grp" :key="f.id" class="import-item">
                  <el-checkbox :value="f.id">
                    <el-icon :size="14" style="vertical-align: -2px">
                      <Film v-if="f.is_video" /><Document v-else />
                    </el-icon>
                    <span class="ii-title">{{ f.file_name }}</span>
                    <span class="ii-meta">{{ formatSize(f.file_size) }}</span>
                  </el-checkbox>
                </div>
              </el-checkbox-group>
            </template>
            <el-empty v-if="!Object.keys(importFileGroups).length" description="云盘里没有可导入的文件" :image-size="60" />
          </div>
        </el-tab-pane>
      </el-tabs>
      <template #footer>
        <span class="import-count">已选 {{ importSelectionCount }} 项</span>
        <el-button @click="importDialog = false">取消</el-button>
        <el-button type="primary" :loading="importBusy" :disabled="!importSelectionCount" @click="confirmImport">
          导入到隐私空间
        </el-button>
      </template>
    </el-dialog>

    <!-- 拖入文件时的全屏遮罩 -->
    <div v-if="dragDepth > 0" class="drop-mask">
      <div class="drop-hint">
        <el-icon size="52"><UploadFilled /></el-icon>
        <p>松开鼠标，选择上传位置</p>
      </div>
    </div>

    <!-- 拖拽上传：询问上传位置 -->
    <el-dialog v-model="dropDialog" title="选择上传位置" width="460px">
      <p class="drop-summary">已拖入 <b>{{ dropFiles.length }}</b> 个文件（共 {{ formatSize(dropFiles.reduce((s, f) => s + f.size, 0)) }}）</p>
      <el-form label-position="top">
        <el-form-item label="上传到哪个云盘">
          <el-radio-group v-model="dropTarget.drive">
            <el-radio value="private">我的私有云盘（仅自己可见）</el-radio>
            <el-radio value="family">家庭云盘（家人共享）</el-radio>
          </el-radio-group>
        </el-form-item>
        <el-form-item label="上传到哪个文件夹">
          <el-select v-model="dropTarget.folderId" style="width: 100%">
            <el-option label="当前所在目录（推荐）" value="current" />
            <el-option label="根目录（全部文件）" value="root" />
            <el-option v-for="f in dropFolderOptions" :key="f.id" :label="f.displayName" :value="f.id" />
          </el-select>
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="dropDialog = false">取消</el-button>
        <el-button type="primary" :loading="dropUploading" @click="startDropUpload">
          <el-icon><Upload /></el-icon> 开始上传
        </el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { ref, reactive, computed, onMounted, onUnmounted, nextTick, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useUserStore } from '@/stores/user'
import { useRealtime } from '@/composables/useRealtime'
import { cloud } from '@/api'
import { user as userApi } from '@/api'
import { media as mediaApi } from '@/api'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Document, Download, Delete, Folder, FolderAdd, Refresh, RefreshRight, Upload, VideoPlay, Rank, FullScreen, Film, CaretRight, CaretLeft, EditPen, List, Lock, SwitchButton, FolderChecked, MoreFilled } from '@element-plus/icons-vue'
import dayjs from 'dayjs'
import CloudVideoThumb from '@/components/CloudVideoThumb.vue'
import VideoPlayer from '@/components/VideoPlayer.vue'
import TransferPanel from '@/components/TransferPanel.vue'
import { useTransferCenter, queuedUploadRequest } from '@/composables/useTransferCenter'
import { privacy as privacyApi, privacyToken } from '@/api'

const userStore = useUserStore()
const route = useRoute()
const router = useRouter()
const { onEvent } = useRealtime()
// 支持从首页快捷入口 /cloud?tab=family 直接落到家庭云盘
const activeTab = ref(route.query.tab === 'family' ? 'family' : 'private')
const usage = reactive({ private: {}, family: {}, quotaGb: 20, quotaBytes: 20 * 1024 ** 3, familyQuotaGb: 20, globalQuotaGb: 20, drives: [] })

// ---- Folder navigation state ----
const privateFolderStack = ref([{ id: null, name: '全部文件' }])
const familyFolderStack = ref([{ id: null, name: '全部文件' }])
const privateFolders = ref([])
const familyFolders = ref([])

const privateFiles = ref([])
const familyFiles = ref([])
const privateLoading = ref(false)
const familyLoading = ref(false)

// ---- 影视模块（自动分集）状态 ----
// 视图偏好：URL 参数优先，其次沿用上次的选择（localStorage），默认文件视图
const VIEW_LS = 'cloudPrivateView'
const lsGet = (k) => { try { return localStorage.getItem(k) } catch (e) { return null } }
const lsSet = (k, v) => { try { localStorage.setItem(k, v) } catch (e) { /* ignore */ } }
const initView = () => {
  const q = String(route.query.view || '')
  if (q === 'media' || q === 'files' || q === 'privacy') return q
  return lsGet(VIEW_LS) === 'media' || lsGet(VIEW_LS) === 'privacy' ? lsGet(VIEW_LS) : 'files'
}
const privateView = ref(initView()) // files = 文件视图, media = 影视视图
const mediaLoading = ref(false)
const mediaData = reactive({ scope: {}, stats: {}, groups: [] })
const mediaScopeFolderId = ref('')          // 扫描范围：空 = 整个私有云盘
const mediaFolderOptions = ref([])          // 可供选择的根目录（带完整路径）
const activeSeries = ref(null)              // 当前查看剧集的分组
const seriesDialog = ref(false)

// 上传 / 删除 / 移动后影视库自动同步（默认开启，偏好写本地）
const mediaAutoSync = ref(localStorage.getItem('mediaAutoSync') !== '0')
watch(mediaAutoSync, (v) => localStorage.setItem('mediaAutoSync', v ? '1' : '0'))
const mediaSig = ref('')                    // 当前影视数据的指纹
let mediaSyncTimer = null
let mediaPollTimer = null

// ---- 连播（自动播放下一集） ----
const autoPlayNext = ref(localStorage.getItem('mediaAutoPlayNext') !== '0')
watch(autoPlayNext, (v) => localStorage.setItem('mediaAutoPlayNext', v ? '1' : '0'))
const playQueue = ref([])                   // 当前播放队列（某部剧的分集 或 未识别列表）
const playIndex = ref(-1)
const playQueueKey = ref('')                // 队列所属分组 key，影视数据刷新后用于重绑
const nextTip = reactive({ show: false, seconds: 0, name: '' })
let nextCountdownTimer = null

const previewDialog = ref(false)
const previewFile = ref(null)
const previewType = ref('')
const previewPlayerRef = ref(null)   // 统一播放器实例（VideoPlayer）

// Folder create dialog
const folderDialog = ref(false)
const newFolderName = ref('')
const folderLoading = ref(false)
const folderDialogDrive = ref('private')

// Move file dialog
const moveDialog = ref(false)
const moveFile = ref(null)
const moveTargetId = ref(0)
const moveLoading = ref(false)
const moveIds = ref([]) // 批量移动时为目标文件 id 列表，单个移动时长度为 1

// ---- 批量管理（私有盘文件视图）----
const selMode = ref(false)
const selIds = ref([])
const toggleSelMode = () => {
  selMode.value = !selMode.value
  if (!selMode.value) selIds.value = []
}
const toggleSel = (id) => {
  const i = selIds.value.indexOf(id)
  if (i >= 0) selIds.value.splice(i, 1)
  else selIds.value.push(id)
}
const selAllFiles = computed(() =>
  privateFiles.value.length > 0 && privateFiles.value.every((f) => selIds.value.includes(f.id))
)
const toggleSelAll = (v) => {
  selIds.value = v ? privateFiles.value.map((f) => f.id) : []
}
const selVideoIds = computed(() =>
  privateFiles.value.filter((f) => selIds.value.includes(f.id) && isVideoName(f.file_name)).map((f) => f.id)
)
/** 批量模式下点卡片 = 切换选中；点操作按钮（下载/重命名/移动/删除）除外 */
const onFileCardClick = (e, f) => {
  if (e?.target?.closest && e.target.closest('.card-actions')) return
  selMode.value ? toggleSel(f.id) : handlePreview(f)
}
const allFoldersForMove = ref([])

const headers = computed(() => ({ Authorization: `Bearer ${localStorage.getItem('token')}` }))
const privateAction = computed(() => `/api/cloud/private/upload`)
const familyAction = computed(() => `/api/cloud/family/upload`)

const GB = 1024 * 1024 * 1024

const IMAGE_EXTS = ['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'svg', 'ico', 'tiff']
const VIDEO_EXTS = ['mp4', 'mov', 'avi', 'mkv', 'webm', 'flv', 'wmv', 'm4v', '3gp', 'mpeg', 'mpg']

const extName = (filename = '') => {
  const parts = filename.split('.')
  return parts.length > 1 ? parts.pop().toUpperCase() : '?'
}
const fileType = (filename = '') => {
  const ext = extName(filename).toLowerCase()
  if (IMAGE_EXTS.includes(ext)) return 'image'
  if (VIDEO_EXTS.includes(ext)) return 'video'
  return 'other'
}

/** 隐私文件的流出接口都要求 ptoken（privacyGate），这里按文件标记自动拼 */
const withPtoken = (url, f) =>
  f && f.is_privacy && privacyToken.get()
    ? `${url}&ptoken=${encodeURIComponent(privacyToken.get())}`
    : url

const previewUrl = (f) => {
  if (!f) return ''
  const token = localStorage.getItem('token') || ''
  return withPtoken(`/api/cloud/file/${f.id}/preview?token=${encodeURIComponent(token)}`, f)
}

// 缩略图地址（小图，服务端缓存）
const thumbUrl = (f) => {
  if (!f) return ''
  const token = localStorage.getItem('token') || ''
  return withPtoken(`/api/cloud/file/${f.id}/thumb?token=${encodeURIComponent(token)}`, f)
}

// 图片卡片：原图首次加载完成后，生成小缩略图上传缓存（下次直接用小图，不再下原图）
const thumbUploaded = new Set()
const onCardImgLoad = (f, ev) => {
  if (!f || f.has_thumb || thumbUploaded.has(f.id)) return
  // 小文件 / SVG 不值得生成缩略图
  const ext = extName(f.file_name).toLowerCase()
  if (f.file_size < 150 * 1024 || ext === 'svg' || ext === 'gif') return
  thumbUploaded.add(f.id)
  const img = ev?.target
  if (!img || !img.naturalWidth || !img.naturalHeight) return
  const W = 480
  const H = Math.round(img.naturalHeight * (W / img.naturalWidth))
  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  canvas.getContext('2d').drawImage(img, 0, 0, W, H)
  canvas.toBlob((blob) => {
    if (!blob) return
    fetch(`/api/cloud/file/${f.id}/thumb`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${localStorage.getItem('token') || ''}`,
        'Content-Type': 'image/jpeg'
      },
      body: blob
  }).then(r => {
    // 本会话继续显示已加载的原图，不切换避免闪烁；下次进页面服务端已带 has_thumb
  }).catch(() => { /* 静默失败 */ })
  }, 'image/jpeg', 0.72)
}

const formatSize = (bytes = 0) => {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < GB) return `${(bytes / 1024 / 1024).toFixed(1)} MB`
  return `${(bytes / GB).toFixed(2)} GB`
}
const pct = (bytes = 0, quotaBytes) => {
  const q = quotaBytes || usage.quotaBytes || GB * 20
  return Math.min(100, Number(((bytes / q) * 100).toFixed(1)))
}
// el-progress 的 color 走 SVG stroke 属性，var() 无效 → 实时读 Token 值
const tokenColor = (name, fallback) =>
  (getComputedStyle(document.documentElement).getPropertyValue(name) || '').trim() || fallback
const barColor = (bytes = 0) => {
  const p = pct(bytes)
  if (p >= 90) return tokenColor('--danger', '#BC4B3C')
  if (p >= 70) return tokenColor('--accent-warm', '#C47E4C')
  return tokenColor('--primary', '#2F6D7A')
}
const roleLabel = (role) => ({ 4: '超管', 3: '正常', 2: '限制', 1: '普通账户' }[role] || '普通账户')
const formatTime = (t) => (t ? dayjs(t).format('YYYY-MM-DD HH:mm') : '')

// ---- Folder navigation helpers ----
const currentFolderId = (drive) => {
  const stack = drive === 'private' ? privateFolderStack.value : familyFolderStack.value
  return stack[stack.length - 1].id
}

const loadUsage = async () => {
  try {
    const res = await cloud.usage()
    Object.assign(usage, res.data)
  } catch (e) {
    // keep previous values
  }
}

// ---- 管理员调整成员云盘配额 ----
const quotaDialog = ref(false)
const quotaLoading = ref(false)
const quotaTarget = ref(null)
const quotaInput = ref(10)
const quotaUseDefault = ref(false)

const openQuotaDialog = (row) => {
  quotaTarget.value = row
  quotaInput.value = row.quotaGb || usage.globalQuotaGb || 10
  quotaUseDefault.value = !row.usingCustomQuota
  quotaDialog.value = true
}

const handleSetQuota = async () => {
  if (!quotaTarget.value) return
  if (!quotaUseDefault.value && (!quotaInput.value || quotaInput.value < 0.5)) {
    ElMessage.warning('请输入有效的空间大小（至少 0.5 GB）')
    return
  }
  quotaLoading.value = true
  try {
    const payload = quotaUseDefault.value ? { quotaGb: null } : { quotaGb: quotaInput.value }
    const res = await userApi.setCloudQuota(quotaTarget.value.userId, payload)
    ElMessage.success(res.message || '配额已更新')
    quotaDialog.value = false
    loadUsage()
  } catch (e) {
    ElMessage.error(e?.message || '保存失败')
  } finally {
    quotaLoading.value = false
  }
}

const loadFolders = async (drive) => {
  const parentId = currentFolderId(drive)
  try {
    const res = await cloud.listFolders({ drive, parentId: parentId || '' })
    if (drive === 'private') privateFolders.value = res.data
    else familyFolders.value = res.data
  } catch (e) {
    if (drive === 'private') privateFolders.value = []
    else familyFolders.value = []
  }
}

const loadPrivate = async () => {
  privateLoading.value = true
  try {
    const folderId = currentFolderId('private')
    const res = await cloud.privateList({ folderId: folderId || '' })
    privateFiles.value = res.data
    await loadFolders('private')
  } finally {
    privateLoading.value = false
  }
}
const loadFamily = async () => {
  familyLoading.value = true
  try {
    const folderId = currentFolderId('family')
    const res = await cloud.familyList({ folderId: folderId || '' })
    familyFiles.value = res.data
    await loadFolders('family')
  } finally {
    familyLoading.value = false
  }
}

const loadAll = async () => {
  await loadUsage()
  if (activeTab.value === 'private') {
    await loadPrivate()
    if (privateView.value === 'media') await loadMedia()
  } else await loadFamily()
}

const onTabChange = () => {
  if (activeTab.value === 'private') {
    loadPrivate()
    if (privateView.value === 'media') loadMedia()
  } else loadFamily()
}

// ---- 影视模块（自动分集）----
const switchPrivateView = (v, syncUrl = true) => {
  // 隐私视图必须先过密码关，成功后才真正切换
  if (v === 'privacy') {
    ensurePrivacyEnter(syncUrl)
    return
  }
  privateView.value = v
  lsSet(VIEW_LS, v)
  // 把当前视图写回 URL：手机用系统返回键/侧滑返回时，回到的就是影视视图而不是文件视图
  if (syncUrl) {
    const q = { ...route.query }
    if (v === 'media') q.view = 'media'
    else delete q.view
    router.replace({ path: '/cloud', query: q })
  }
  if (v === 'media') {
    loadMediaFolders()
    loadMedia({ silent: true })
    startMediaPolling()
  } else {
    stopMediaPolling()
  }
}

// ==================== 隐私云盘 ====================
// ptoken 用 ref 而不是 computed：sessionStorage 不是响应式源，computed 会把第一次读到的空值缓存住
const ptoken = ref(privacyToken.get())
const syncPtoken = () => { ptoken.value = privacyToken.get() }
const privacyLoading = ref(false)
const privacyData = reactive({ scope: {}, stats: {}, groups: [] })
const privacyBusy = ref(false)
const privacyDialog = ref(false)
const privacyMode = ref('unlock')     // setup = 首次创建 | unlock = 输密码进入
const privacyPwd1 = ref('')
const privacyPwd2v = ref('')
const privacyPwd2 = ref(null)
// 隐私云盘 = 完整的文件视图（文件夹导航/上传/批量） + 影视视图（自动分集扫描）
const privacyTab = ref('files')            // files = 文件视图 | media = 影视视图
const privacyFolderStack = ref([{ id: null, name: '隐私云盘' }])
const privacyFolders = ref([])             // 当前目录下的文件夹（与私有盘共用目录树）
const privacyAllFiles = ref([])            // 当前目录下的全部隐私文件（含视频）
const currentPrivacyFolderId = computed(() => privacyFolderStack.value[privacyFolderStack.value.length - 1].id)

/** 上传到隐私：el-upload 直传，额外带 privacy=1 与解锁凭据 */
const privacyUploadHeaders = computed(() => ({
  Authorization: `Bearer ${localStorage.getItem('token') || ''}`,
  'x-privacy-token': privacyToken.get()
}))

/** 试图进入隐私视图：没设密码先创建；设了且本地凭据没过期直接进，否则弹解锁 */
const ensurePrivacyEnter = async (syncUrl = true) => {
  let configured = false
  try {
    const res = await privacyApi.status()
    configured = !!res.data?.configured
  } catch (e) {
    ElMessage.error('隐私状态获取失败，请重试')
    return
  }
  if (!configured) {
    privacyMode.value = 'setup'
    privacyPwd1.value = ''
    privacyPwd2v.value = ''
    privacyDialog.value = true
    return
  }
  if (privacyToken.alive()) {
    enterPrivacyView(syncUrl)
    return
  }
  privacyMode.value = 'unlock'
  privacyPwd1.value = ''
  privacyPwd2v.value = ''
  privacyDialog.value = true
}

const enterPrivacyView = (syncUrl = true) => {
  privateView.value = 'privacy'
  lsSet(VIEW_LS, 'privacy')
  // 从隐私播放页返回时带 ptab=media，落到影视视图而不是文件视图
  if (String(route.query.ptab || '') === 'media') privacyTab.value = 'media'
  syncPtoken()
  if (syncUrl) {
    const q = { ...route.query }
    q.view = 'privacy'
    q.ptab = privacyTab.value === 'media' ? 'media' : undefined
    if (!q.ptab) delete q.ptab
    router.replace({ path: '/cloud', query: q })
  }
  loadPrivacy()
}

const confirmPrivacy = async () => {
  const p1 = privacyPwd1.value
  if (!/^\d{6}$/.test(p1)) {
    ElMessage.warning('密码必须是 6 位数字')
    return
  }
  privacyBusy.value = true
  try {
    if (privacyMode.value === 'setup') {
      if (p1 !== privacyPwd2v.value) {
        ElMessage.warning('两次输入的密码不一致，请重新输入')
        return
      }
      await privacyApi.setup({ password: p1, confirm: privacyPwd2v.value })
      ElMessage.success('隐私密码已创建')
    } else {
      await privacyApi.unlock({ password: p1 })
    }
    // 解锁成功后统一拿凭据（setup 后自动解锁，省一次输入）
    const res = await privacyApi.unlock({ password: p1 })
    privacyToken.set(res.data.ptoken, res.data.expiresAt)
    privacyDialog.value = false
    enterPrivacyView()
  } catch (e) {
    // request 封装已 toast 具体错误
  } finally {
    privacyBusy.value = false
  }
}

const onPrivacyDialogClosed = () => {
  privacyPwd1.value = ''
  privacyPwd2v.value = ''
  // 没进成（取消/密码错）就把单选弹回当前实际视图
  if (privateView.value !== 'privacy') {
    privateView.value = lsGet(VIEW_LS) === 'media' ? 'media' : 'files'
  }
}

const lockPrivacy = () => {
  privacyToken.clear()
  syncPtoken()
  privacyFolderStack.value = [{ id: null, name: '隐私云盘' }]
  ElMessage.success('隐私空间已锁定')
  switchPrivateView('media')
}

const loadPrivacy = async () => {
  privacyLoading.value = true
  try {
    const folderId = currentPrivacyFolderId.value
    const [lib, files, folders] = await Promise.all([
      privacyTab.value === 'media' ? privacyApi.library() : Promise.resolve(null),
      privacyApi.files({ folder_id: folderId || '' }),
      cloud.listFolders({ drive: 'private', parentId: folderId || '' })
    ])
    if (lib) {
      Object.assign(privacyData, {
        scope: lib.data.scope || {},
        stats: lib.data.stats || {},
        groups: lib.data.groups || []
      })
    }
    privacyAllFiles.value = files.data || []
    privacyFolders.value = folders.data || []
  } catch (e) {
    if (e?.response?.status === 401) {
      privacyToken.clear()
      ElMessage.warning('隐私空间已锁定，请重新输入密码')
      ensurePrivacyEnter(false)
    }
  } finally {
    privacyLoading.value = false
    // 隐私内容渲染完再通知外层：从播放页返回时滚动位置要等这块内容撑开才能写回
    await nextTick()
    window.dispatchEvent(new Event('page-content-ready'))
  }
}

// 隐私云盘内的双子视图切换：影视视图才需要拉分集库
const switchPrivacyTab = (t) => {
  privacyTab.value = t
  // 把子视图写回 URL：从播放页返回 / 刷新后还能落回影视视图
  if (privateView.value === 'privacy') {
    const q = { ...route.query }
    q.view = 'privacy'
    if (t === 'media') q.ptab = 'media'
    else delete q.ptab
    router.replace({ path: '/cloud', query: q })
  }
  loadPrivacy()
}

// 隐私云盘目录导航（文件夹与私有盘共用一棵树）
const enterPrivacyFolder = (fd) => {
  privacyFolderStack.value.push({ id: fd.id, name: fd.name })
  loadPrivacy()
}
const navigatePrivacy = (idx) => {
  if (idx < privacyFolderStack.value.length - 1) {
    privacyFolderStack.value = privacyFolderStack.value.slice(0, idx + 1)
    loadPrivacy()
  }
}

const VIDEO_EXT_SET = new Set(['mp4', 'mov', 'avi', 'mkv', 'webm', 'flv', 'wmv', 'm4v', '3gp', 'mpeg', 'mpg', 'ts', 'rmvb', 'rm'])
const isVideoName = (name = '') => VIDEO_EXT_SET.has(String(name).split('.').pop().toLowerCase())

// ---- 隐私内容导出 / 下载 ----
const exportFiles = async (ids) => {
  if (!ids.length) return
  try {
    await ElMessageBox.confirm(`确定把选中的 ${ids.length} 个文件导出回云盘吗？导出后在普通云盘和影视库中恢复显示。`, '导出到云盘', {
      confirmButtonText: '导出', type: 'info'
    })
  } catch (e) { return }
  try {
    const res = await privacyApi.export({ fileIds: ids })
    ElMessage.success(res.message || '已导出')
    await loadPrivacy()
  } catch (e) { /* toast 已提示 */ }
}

const exportGroup = (g) => exportFiles(g.episodes.map((e) => e.id))

// 隐私文件的下载/预览/缩略图统一走 handleDownload / previewUrl / thumbUrl（is_privacy 时自动拼 ptoken）

// ---- 隐私空间批量管理 ----
const privacyBatch = ref(false)
const privacySelGroups = ref([])
const privacySelFiles = ref([])

const togglePrivacyBatch = () => {
  privacyBatch.value = !privacyBatch.value
  privacySelGroups.value = []
  privacySelFiles.value = []
}
const togglePrivacyGroup = (key) => {
  const i = privacySelGroups.value.indexOf(key)
  if (i >= 0) privacySelGroups.value.splice(i, 1)
  else privacySelGroups.value.push(key)
}
const togglePrivacyFile = (id) => {
  const i = privacySelFiles.value.indexOf(id)
  if (i >= 0) privacySelFiles.value.splice(i, 1)
  else privacySelFiles.value.push(id)
}
// 文件视图：全选本页文件
const privacySelAllFiles = computed(() =>
  privacyAllFiles.value.length > 0 && privacySelFiles.value.length === privacyAllFiles.value.length
)
const togglePrivacySelAllFiles = (v) => {
  privacySelFiles.value = v ? privacyAllFiles.value.map((f) => f.id) : []
}
// 影视视图：全选合集
const privacySelAll = computed(() =>
  privacyData.groups.length > 0 && privacySelGroups.value.length === privacyData.groups.length
)
const togglePrivacySelAll = (v) => {
  privacySelGroups.value = v ? privacyData.groups.map((g) => g.key) : []
}
/** 批量导出：文件视图选中的文件 + 影视视图选中的合集（展开成集 id），一起交导出接口 */
const exportPrivacySelection = () => {
  const ids = [...privacySelFiles.value]
  for (const g of privacyData.groups) {
    if (privacySelGroups.value.includes(g.key)) g.episodes.forEach((e) => ids.push(e.id))
  }
  if (!ids.length) return
  exportFiles(ids)
  // 导出成功后 loadPrivacy 会刷新，这里顺手清空选择
  privacySelGroups.value = []
  privacySelFiles.value = []
}

/** 隐私文件视图批量移动（文件夹与私有盘共用一棵树） */
const openPrivacyBatchMove = async () => {
  if (!privacySelFiles.value.length) return
  moveIds.value = [...privacySelFiles.value]
  moveFile.value = null
  await loadMoveFolders('private', currentPrivacyFolderId.value)
}

// ---- 从云盘导入 ----
const importDialog = ref(false)
const importTab = ref('groups')
const importLoading = ref(false)
const importBusy = ref(false)
const importGroups = ref([])
const importFileIds = ref([])
const importFilter = ref('')
const cloudOverview = ref([])

const openImportDialog = async () => {
  importGroups.value = []
  importFileIds.value = []
  importFilter.value = ''
  importAsCol.value = false
  importColTitle.value = ''
  importTab.value = 'groups'
  importDialog.value = true
  importLoading.value = true
  try {
    // 普通影视库还没拉过就拉一次（导入「整组同步」靠它）
    if (!mediaData.groups.length && !mediaLoading.value) await loadMedia({ silent: true })
    const res = await privacyApi.cloudOverview()
    cloudOverview.value = res.data || []
  } catch (e) {
    cloudOverview.value = []
  } finally {
    importLoading.value = false
  }
}

const importFileGroups = computed(() => {
  const kw = importFilter.value.trim().toLowerCase()
  const map = {}
  for (const f of cloudOverview.value) {
    if (kw && !String(f.file_name).toLowerCase().includes(kw)) continue
    const key = f.folder_path || ''
    if (!map[key]) map[key] = []
    map[key].push(f)
  }
  return map
})

const importSelectionCount = computed(() => importGroups.value.length + importFileIds.value.length)

// ---- 导入对话框：全选 ----
const importGroupsAll = computed({
  get: () => mediaData.groups.length > 0 && importGroups.value.length === mediaData.groups.length,
  set: (v) => { importGroups.value = v ? mediaData.groups.map((g) => g.key) : [] }
})
const importGroupsSome = computed(() =>
  importGroups.value.length > 0 && importGroups.value.length < mediaData.groups.length
)
const filteredImportIds = computed(() =>
  Object.values(importFileGroups.value).flat().map((f) => f.id)
)
const importFilesAll = computed({
  get: () =>
    filteredImportIds.value.length > 0 &&
    filteredImportIds.value.every((id) => importFileIds.value.includes(id)),
  set: (v) => {
    if (v) importFileIds.value = [...new Set([...importFileIds.value, ...filteredImportIds.value])]
    else importFileIds.value = importFileIds.value.filter((id) => !filteredImportIds.value.includes(id))
  }
})
const importFilesSome = computed(() => {
  const hit = filteredImportIds.value.filter((id) => importFileIds.value.includes(id))
  return hit.length > 0 && hit.length < filteredImportIds.value.length
})

// ---- 导入为合集（文件 tab 勾选的视频收进一个新合集）----
const importAsCol = ref(false)
const importColTitle = ref('')

const confirmImport = async () => {
  if (!importSelectionCount.value) return
  if (importAsCol.value && !importColTitle.value.trim()) {
    ElMessage.warning('已勾选「导入为合集」，请填写合集名称')
    return
  }
  importBusy.value = true
  try {
    const res = await privacyApi.import({
      groupKeys: importGroups.value,
      fileIds: importFileIds.value
    })
    ElMessage.success(`${res.message || '已导入'}（文件保留原目录，可在隐私云盘对应文件夹里找到）`)
    // 顺手把选中的视频收进一个新合集（集号按文件名顺序 1..N）
    if (importAsCol.value) {
      const videoIds = importFileIds.value.filter((id) => {
        const f = cloudOverview.value.find((x) => x.id === id)
        return f && f.is_video
      })
      if (videoIds.length) {
        try {
          const cr = await mediaApi.createCollection(
            { title: importColTitle.value.trim(), fileIds: videoIds },
            ptoken.value
          )
          ElMessage.success(cr.message || `已创建合集「${importColTitle.value.trim()}」`)
        } catch (e) { /* toast 已提示 */ }
      }
    }
    importDialog.value = false
    await loadPrivacy()
    // 普通影视库少了内容，作废指纹让下次进影视视图重新拉
    mediaSig.value = ''
    if (privateView.value === 'media') await loadMedia({ silent: true })
  } catch (e) { /* toast 已提示 */ } finally {
    importBusy.value = false
  }
}

const onPrivacyUploadSuccess = async (response, uploadFile) => {
  transfer.markUploadSuccess(uploadFile)
  if (transfer.uploadingCount.value === 0) {
    if (transfer.hasFailed.value) ElMessage.warning('上传结束，部分文件失败')
    else ElMessage.success('已上传到隐私空间')
    await loadPrivacy()
  }
}

const loadMediaFolders = async () => {
  try {
    const res = await mediaApi.foldersTree()
    mediaFolderOptions.value = res.data || []
  } catch (e) {
    mediaFolderOptions.value = []
  }
}

/**
 * 拉取影视库。
 * @param {boolean} silent true = 后台静默刷新（不显示 loading 遮罩），用于自动同步
 */
const loadMedia = async ({ silent = false } = {}) => {
  if (!silent) mediaLoading.value = true
  try {
    const res = await mediaApi.library({ folderId: mediaScopeFolderId.value || '' })
    Object.assign(mediaData, {
      scope: res.data.scope || {},
      stats: res.data.stats || {},
      groups: res.data.groups || []
    })
    rebindPlayQueue()
    // 顺带拉一次播放记忆点，用于在卡片上标「看到第N集」
    loadMediaProgress()
    // 校准指纹，避免下次轮询重复拉取全量
    try {
      const v = await mediaApi.version({ folderId: mediaScopeFolderId.value || '' })
      mediaSig.value = v.data?.sig || ''
    } catch (e) { /* 指纹失败不影响主流程 */ }
  } catch (e) {
    if (!silent) ElMessage.error('影视扫描失败')
  } finally {
    if (!silent) mediaLoading.value = false
  }
}

/** 影视数据刷新后，重新指向正在播放的剧集队列（集数可能变多了） */
function rebindPlayQueue() {
  if (!playQueueKey.value) return
  const curId = previewFile.value?.id
  const list = mediaData.groups.find((x) => x.key === playQueueKey.value)?.episodes || []
  if (!list.length) return
  playQueue.value = list
  const idx = list.findIndex((e) => e.id === curId)
  playIndex.value = idx >= 0 ? idx : Math.min(Math.max(playIndex.value, 0), list.length - 1)
}

/** 轻量指纹查询：判断云盘里的视频有没有增删 */
const fetchMediaSig = async () => {
  try {
    const res = await mediaApi.version({ folderId: mediaScopeFolderId.value || '' })
    return res.data?.sig || ''
  } catch (e) {
    return null
  }
}

/**
 * 变化时同步：指纹不一致才拉全量。
 * @returns {Promise<boolean>} 是否发生了更新
 */
const syncMediaIfChanged = async () => {
  if (!mediaAutoSync.value) return false
  const sig = await fetchMediaSig()
  if (sig === null || sig === mediaSig.value) return false
  await loadMedia({ silent: true })
  return true
}

/** 上传/删除/移动后延迟一小会儿同步（等后端写库完成） */
const scheduleMediaSync = (delay = 600) => {
  if (!mediaAutoSync.value) return
  clearTimeout(mediaSyncTimer)
  mediaSyncTimer = setTimeout(async () => {
    if (privateView.value !== 'media' || activeTab.value !== 'private') {
      // 不在影视视图：作废指纹，切过去时自然会重新拉取
      mediaSig.value = ''
      return
    }
    const before = mediaData.stats.videos || 0
    const changed = await syncMediaIfChanged()
    if (changed) {
      const after = mediaData.stats.videos || 0
      const diff = after - before
      if (diff > 0) ElMessage.success(`影视库已自动同步：新增 ${diff} 个视频`)
      else if (diff < 0) ElMessage.info(`影视库已自动同步：移除 ${-diff} 个视频`)
      else ElMessage.success('影视库已自动同步')
    }
  }, delay)
}

/** 影视视图下定时检查是否有新视频（页面不可见时不打扰） */
const startMediaPolling = () => {
  stopMediaPolling()
  mediaPollTimer = setInterval(async () => {
    if (document.hidden) return
    if (mediaLoading.value || previewDialog.value) return
    const changed = await syncMediaIfChanged()
    if (changed) ElMessage.success('检测到新视频，影视库已自动同步')
  }, 15000)
}
const stopMediaPolling = () => {
  if (mediaPollTimer) clearInterval(mediaPollTimer)
  mediaPollTimer = null
}

const onMediaAutoSyncChange = (v) => {
  if (v) {
    startMediaPolling()
    scheduleMediaSync(200)
  } else {
    stopMediaPolling()
  }
}

const openSeries = (group) => {
  activeSeries.value = group
  seriesDialog.value = true
}

/** 点整张卡片 → 进入独立播放页，自动从上次的位置续播 */
const openPlayer = (group) => {
  router.push(`/media/${encodeURIComponent(group.key)}`)
}

/** 播放进度（记忆点）：key -> { file_id, episode_no, position }，用于在卡片上标「看到第N集」 */
const progressMap = reactive({})
const loadMediaProgress = async () => {
  try {
    const res = await mediaApi.progressList()
    Object.keys(progressMap).forEach((k) => delete progressMap[k])
    Object.assign(progressMap, res.data || {})
  } catch (e) { /* 没进度时静默忽略 */ }
}

// 剧集卡片封面：优先取该合集里「已有缩略图」的那一集（通常是第 1 集，也可能第 1 集没抓到帧）。
// 按文件 id 缓存同一个对象，避免每次渲染都生成新对象导致封面组件重新挂载、重复抓帧
const posterCache = new Map()
const posterFile = (g) => {
  const eps = g.episodes || []
  if (!eps.length) return null
  const ep = eps.find((e) => e.has_thumb) || eps[0]
  if (!posterCache.has(ep.id)) {
    posterCache.set(ep.id, { id: ep.id, file_name: ep.file_name, has_thumb: ep.has_thumb })
  } else {
    // 刷新后服务端已有缩略图时同步到缓存对象（否则整个会话都停在占位图）
    const cached = posterCache.get(ep.id)
    cached.file_name = ep.file_name
    if (ep.has_thumb) cached.has_thumb = 1
  }
  return posterCache.get(ep.id)
}

// 影视条目 -> 云盘文件对象，复用现有的预览/下载能力
const asFile = (item) => ({
  id: item.id,
  file_name: item.file_name,
  file_size: item.file_size,
  has_thumb: item.has_thumb
})

// ---------------- 连播逻辑 ----------------
const clearNextCountdown = () => {
  if (nextCountdownTimer) clearInterval(nextCountdownTimer)
  nextCountdownTimer = null
  nextTip.show = false
  nextTip.seconds = 0
  nextTip.name = ''
}

const previewHasPrev = computed(() => playIndex.value > 0 && playIndex.value < playQueue.value.length)
const previewHasNext = computed(
  () => playIndex.value >= 0 && playIndex.value < playQueue.value.length - 1
)
const previewProgressText = computed(() =>
  playIndex.value >= 0 && playQueue.value.length > 1
    ? `第 ${playIndex.value + 1} / ${playQueue.value.length} 集`
    : ''
)

/** 播放器组件出现后重新加载并播放（改 src 不会自动 load） */
const startPlayback = async () => {
  await nextTick()
  for (let i = 0; i < 20 && !previewPlayerRef.value; i++) {
    await new Promise((r) => setTimeout(r, 60))
  }
  await previewPlayerRef.value?.reload()
}

/** 打开影视队列里的某一项并开始播放 */
const openQueueItem = async (item, index, { key = '' } = {}) => {
  if (!item) return
  clearNextCountdown()
  playQueueKey.value = key
  playIndex.value = index ?? playQueue.value.findIndex((x) => x.id === item.id)
  previewFile.value = asFile(item)
  previewType.value = fileType(item.file_name)
  previewDialog.value = true
  await startPlayback()
}

/** 剧集弹窗里播放某一集：整部剧进入连播队列 */
const playEpisode = (ep) => {
  const list = activeSeries.value?.episodes || []
  const idx = list.findIndex((e) => e.id === ep.id)
  seriesDialog.value = false
  playQueue.value = list
  openQueueItem(ep, idx >= 0 ? idx : 0, { key: activeSeries.value?.key || '' })
}

/** 未识别列表也支持顺序连播（老的未识别分组已取消，保留兼容） */
const playUnmatched = (u) => {
  const g = mediaData.groups.find((x) => x.episodes?.some((e) => e.id === u.id))
  const list = g?.episodes || [u]
  const idx = list.findIndex((x) => x.id === u.id)
  playQueue.value = list
  openQueueItem(u, idx >= 0 ? idx : 0, { key: g?.key || '' })
}

const jumpToIndex = async (idx) => {
  if (idx < 0 || idx >= playQueue.value.length) return
  clearNextCountdown()
  const wasFullscreen = !!(document.fullscreenElement || document.webkitFullscreenElement)
  playIndex.value = idx
  previewFile.value = asFile(playQueue.value[idx])
  previewType.value = fileType(playQueue.value[idx].file_name)
  previewDialog.value = true
  await startPlayback()
  if (wasFullscreen) {
    await previewPlayerRef.value?.enterFullscreen()
  }
}

const playNextEpisode = () => jumpToIndex(playIndex.value + 1)
const playPrevEpisode = () => jumpToIndex(playIndex.value - 1)

/** 一集播完：倒计时结束自动进入下一集 */
const onVideoEnded = () => {
  const next = playQueue.value[playIndex.value + 1]
  if (!next || !autoPlayNext.value) {
    if (!next) ElMessage.info('已经是最后一集了')
    return
  }
  let left = 5
  nextTip.name = next.episode ? `第 ${next.episode} 集` : next.file_name
  nextTip.seconds = left
  nextTip.show = true
  if (nextCountdownTimer) clearInterval(nextCountdownTimer)
  nextCountdownTimer = setInterval(() => {
    left -= 1
    if (left <= 0) {
      clearNextCountdown()
      jumpToIndex(playIndex.value + 1)
      return
    }
    nextTip.seconds = left
  }, 1000)
}

// Enter a subfolder
const enterFolder = (drive, folder) => {
  const stack = drive === 'private' ? privateFolderStack : familyFolderStack
  stack.value.push({ id: folder.id, name: folder.name })
  if (drive === 'private') loadPrivate()
  else loadFamily()
}

// Navigate to a breadcrumb level
const navigateTo = (drive, index) => {
  const stack = drive === 'private' ? privateFolderStack : familyFolderStack
  if (index < stack.value.length - 1) {
    stack.value = stack.value.slice(0, index + 1)
    if (drive === 'private') loadPrivate()
    else loadFamily()
  }
}

// ---- Folder create ----
const openFolderDialog = (drive) => {
  folderDialogDrive.value = drive
  newFolderName.value = ''
  folderDialog.value = true
}

const handleCreateFolder = async () => {
  if (!newFolderName.value.trim()) {
    ElMessage.warning('请输入文件夹名称')
    return
  }
  folderLoading.value = true
  try {
    const drive = folderDialogDrive.value
    if (drive === 'privacy') {
      // 隐私云盘与私有盘共用目录树，只是在隐私视图里创建/管理
      await cloud.createFolder({
        drive_type: 'private',
        name: newFolderName.value.trim(),
        parent_id: currentPrivacyFolderId.value || undefined
      })
      ElMessage.success('文件夹创建成功')
      folderDialog.value = false
      await loadPrivacy()
      return
    }
    await cloud.createFolder({
      drive_type: drive,
      name: newFolderName.value.trim(),
      parent_id: currentFolderId(drive) || undefined
    })
    ElMessage.success('文件夹创建成功')
    folderDialog.value = false
    await loadFolders(drive)
  } catch (e) {
    ElMessage.error(e?.response?.data?.message || '创建失败')
  } finally {
    folderLoading.value = false
  }
}

// ---- Folder delete ----
const handleDeleteFolder = async (folder) => {
  try {
    await ElMessageBox.confirm(`确定删除文件夹「${folder.name}」吗？文件夹必须为空才能删除。`, '删除文件夹', {
      type: 'warning',
      confirmButtonText: '删除',
      cancelButtonText: '取消',
      confirmButtonClass: 'el-button--danger'
    })
  } catch {
    return
  }
  try {
    await cloud.deleteFolder(folder.id)
    ElMessage.success('文件夹已删除')
    if (privateView.value === 'privacy') {
      await loadPrivacy()
    } else {
      const drive = activeTab.value
      await loadFolders(drive)
    }
  } catch (e) {
    ElMessage.error(e?.response?.data?.message || '删除失败')
  }
}

// ---- Move file（单个 / 批量共用）----
const openMoveDialog = async (file) => {
  moveIds.value = [file.id]
  moveFile.value = file
  await loadMoveFolders(file.drive_type, file.folder_id)
}

const openBatchMove = async () => {
  if (!selIds.value.length) return
  moveIds.value = [...selIds.value]
  moveFile.value = null
  await loadMoveFolders('private', currentFolderId('private'))
}

const loadMoveFolders = async (drive, currentParent) => {
  moveTargetId.value = 0
  // Load all folders in this drive for the selector
  try {
    // Get root-level folders
    const rootRes = await cloud.listFolders({ drive, parentId: '' })
    allFoldersForMove.value = rootRes.data.map(f => ({ ...f, displayName: f.name }))
    // Also include subfolders of current folder if we're inside one
    if (currentParent) {
      const subRes = await cloud.listFolders({ drive, parentId: currentParent })
      subRes.data.forEach(f => {
        allFoldersForMove.value.push({ ...f, displayName: `${f.name}` })
      })
    }
  } catch (e) {
    allFoldersForMove.value = []
  }
  moveDialog.value = true
}

const handleMove = async () => {
  if (!moveIds.value.length) return
  moveLoading.value = true
  try {
    const targetId = moveTargetId.value === 0 ? null : moveTargetId.value
    let ok = 0
    let fail = 0
    let lastErr = ''
    for (const id of moveIds.value) {
      try {
        await cloud.moveFile(id, targetId)
        ok++
      } catch (e) {
        fail++
        lastErr = e?.response?.data?.message || ''
      }
    }
    if (fail) {
      ElMessage.warning(`已移动 ${ok} 个，${fail} 个失败${lastErr ? `：${lastErr}` : ''}`)
    } else {
      ElMessage.success(`已移动 ${ok} 个文件`)
    }
    moveDialog.value = false
    if (privateView.value === 'privacy') {
      privacySelFiles.value = []
      await loadPrivacy()
    } else {
      selIds.value = []
      loadAll()
    }
  } catch (e) {
    ElMessage.error(e?.response?.data?.message || '移动失败')
  } finally {
    moveLoading.value = false
  }
}

// ---- 收进影视合集（新建 / 加入已有）----
const colDialog = ref(false)
const colMode = ref('new')
const colTitle = ref('')
const colKey = ref('')
const colLoading = ref(false)

const openColDialog = async () => {
  if (!selVideoIds.value.length) {
    ElMessage.warning('请先勾选要收进合集的视频文件')
    return
  }
  colMode.value = mediaData.groups.length ? 'join' : 'new'
  colTitle.value = ''
  colKey.value = ''
  colDialog.value = true
  // 影视库还没拉过就拉一次，让「加入已有合集」有得选
  if (!mediaData.groups.length && !mediaLoading.value) await loadMedia({ silent: true })
}

const confirmCollection = async () => {
  const ids = selVideoIds.value
  if (!ids.length) return
  if (colMode.value === 'new' && !colTitle.value.trim()) {
    ElMessage.warning('请输入合集名称')
    return
  }
  if (colMode.value === 'join' && !colKey.value) {
    ElMessage.warning('请选择要加入的合集')
    return
  }
  colLoading.value = true
  try {
    const payload = colMode.value === 'new'
      ? { title: colTitle.value.trim(), fileIds: ids }
      : { key: colKey.value, fileIds: ids }
    const res = await mediaApi.createCollection(payload)
    ElMessage.success(res.message || '已收进合集')
    colDialog.value = false
    selIds.value = []
    mediaSig.value = ''
    await loadMedia({ silent: true })
  } catch (e) { /* toast 已提示 */ } finally {
    colLoading.value = false
  }
}

// ---- 合集卡片「更多」菜单：重命名 / 管理分集 ----
const onSeriesCmd = async (cmd, g) => {
  const isPrv = String(g.key || '').startsWith('prv_')
  if (cmd === 'rename') {
    let name = ''
    try {
      ({ value: name } = await ElMessageBox.prompt(
        '输入新的合集名称。组内视频的集号会一并固定下来，之后系统识别出错也不会打乱顺序。',
        `重命名「${g.title}」`,
        {
          inputValue: g.title,
          confirmButtonText: '重命名',
          cancelButtonText: '取消',
          inputPattern: /\S+/,
          inputErrorMessage: '名称不能为空'
        }
      ))
    } catch (e) { return }
    try {
      const res = await mediaApi.renameGroup(g.key, name.trim(), isPrv ? ptoken.value : undefined)
      ElMessage.success(res.message || '合集已重命名')
      if (isPrv) await loadPrivacy()
      else {
        mediaSig.value = ''
        await loadMedia({ silent: true })
      }
    } catch (e) { /* toast 已提示 */ }
    return
  }
  if (cmd === 'episodes') openManageEpisodes(g)
}

// ---- 管理分集 ----
const manageDialog = ref(false)
const manageGroup = ref(null)
const manageList = ref([])
const manageLoading = ref(false)

const openManageEpisodes = (g) => {
  manageGroup.value = g
  manageList.value = g.episodes.map((e) => ({
    id: e.id,
    file_name: e.file_name,
    file_size: e.file_size,
    episode: e.episode
  }))
  manageDialog.value = true
}

const manageToken = () =>
  String(manageGroup.value?.key || '').startsWith('prv_') ? ptoken.value : undefined

const resetEpisode = async (ep, mode) => {
  try {
    await mediaApi.setEpisode(ep.id, { mode }, manageToken())
    ElMessage.success(mode === 'reset-all' ? '已移出合集' : '已恢复自动集号')
    manageList.value = manageList.value.filter((x) => x.id !== ep.id)
  } catch (e) { /* toast 已提示 */ }
}

const saveEpisodes = async () => {
  for (const ep of manageList.value) {
    if (!Number.isInteger(ep.episode) || ep.episode < 1) {
      ElMessage.warning(`「${ep.file_name}」的集号无效，请填 1~9999 的整数`)
      return
    }
  }
  manageLoading.value = true
  try {
    for (const ep of manageList.value) {
      await mediaApi.setEpisode(ep.id, { mode: 'set', episode: ep.episode }, manageToken())
    }
    ElMessage.success('集号已保存')
    manageDialog.value = false
    if (String(manageGroup.value?.key || '').startsWith('prv_')) await loadPrivacy()
    else {
      mediaSig.value = ''
      await loadMedia({ silent: true })
    }
  } catch (e) { /* toast 已提示 */ } finally {
    manageLoading.value = false
  }
}

// ---- 传输中心（上传 + 下载任务统一管理，面板由 TransferPanel 渲染） ----
const transfer = useTransferCenter()
const beforeUpload = transfer.beforeUpload
const onUploadProgress = transfer.onUploadProgress

// 上传中/下载中关闭或刷新页面时给出浏览器级警告
const beforeUnloadHandler = (e) => {
  // 页面要走了，先通知服务端清理临时包（不弹拦截框，静默收尾）
  flushZipJobs()
  if (transfer.isBusy.value) {
    e.preventDefault()
    e.returnValue = ''
  }
}

const onSuccess = async (response, uploadFile) => {
  transfer.markUploadSuccess(uploadFile)
  // 全部上传任务结束后才提示并刷新列表（下载任务不影响刷新）
  if (transfer.uploadingCount.value === 0) {
    if (transfer.hasFailed.value) {
      ElMessage.warning('上传结束，部分文件上传失败，请重试失败的文件')
    } else {
      ElMessage.success('全部上传完成')
    }
    // 影视库自动同步：新上传的视频立刻进入分集
    const before = mediaData.stats.videos || 0
    await loadAll()
    const after = mediaData.stats.videos || 0
    if (after > before) ElMessage.success(`已同步 ${after - before} 个新视频到影视库`)
    scheduleMediaSync()
  }
}

const onError = (err, uploadFile) => {
  transfer.markUploadError(uploadFile)
  let msg = '上传失败，请重试'
  try {
    // 413 = 超出配额拦截，优先展示服务端给出的详细空间信息
    if (err?.response?.data?.message) msg = err.response.data.message
    else if (err?.status === 413) msg = '云盘空间不足，上传被拒绝'
    else if (err?.message && err.message !== 'Failed to fetch') msg = err.message
  } catch (e) {}
  ElMessage.error(`「${uploadFile?.name || '文件'}」${msg}`)
  if (transfer.uploadingCount.value === 0) {
    loadAll()
    scheduleMediaSync()
  }
}

// ---- 拖拽上传：从电脑把文件拖到云盘页面任意位置 ----
// 拖入即弹「选择上传位置」对话框：默认选中当前所在云盘（在私有盘视图拖入就优先私有盘），
// 文件夹默认跟随当前目录，也可以改传根目录或其他文件夹。确认后走与普通上传相同的接口和传输面板。
const dragDepth = ref(0)          // dragenter/dragleave 成对触发，用计数判断是否还在页面内
const dropDialog = ref(false)
const dropUploading = ref(false)
const dropFiles = ref([])
const dropTarget = reactive({ drive: 'private', folderId: 'current' })
const dropFolderOptions = ref([])

const onDragEnter = () => {
  dragDepth.value++
  if (dragDepth.value === 1) {
    // 默认目标跟随当前视图：在家庭盘 tab 拖入就默认家庭云盘
    dropTarget.drive = activeTab.value === 'family' ? 'family' : 'private'
    dropTarget.folderId = 'current'
  }
}
const onDragLeave = () => {
  dragDepth.value = Math.max(0, dragDepth.value - 1)
}
const onDropFile = async (e) => {
  dragDepth.value = 0
  const files = Array.from(e.dataTransfer?.files || [])
  if (!files.length) return
  // 隐私空间上传需要独立密码凭据（x-privacy-token），拖拽通道不进隐私盘
  dropFiles.value = files
  dropTarget.drive = activeTab.value === 'family' ? 'family' : 'private'
  dropTarget.folderId = 'current'
  dropDialog.value = true
  await loadDropFolders(dropTarget.drive)
}

// 根级文件夹作为可选位置（子文件夹仍可在上传后用「移动到…」调整）
const loadDropFolders = async (drive) => {
  dropFolderOptions.value = []
  try {
    const res = await cloud.listFolders({ drive, parentId: '' })
    dropFolderOptions.value = (res.data || []).map((f) => ({ ...f, displayName: f.name }))
  } catch (err) { /* 文件夹加载失败不阻塞上传 */ }
}

watch(() => dropTarget.drive, (d) => {
  if (dropDialog.value) loadDropFolders(d)
})

const startDropUpload = async () => {
  const files = dropFiles.value
  if (!files.length) return
  dropUploading.value = true
  const drive = dropTarget.drive
  let folderId = ''
  if (dropTarget.folderId === 'current') folderId = currentFolderId(drive) || ''
  else if (dropTarget.folderId !== 'root') folderId = dropTarget.folderId
  const url = drive === 'family' ? '/api/cloud/family/upload' : '/api/cloud/private/upload'
  const token = localStorage.getItem('token') || ''

  for (const f of files) {
    const uid = transfer.addTask({ name: f.name, size: f.size, kind: 'upload' })
    await new Promise((resolve) => {
      const fd = new FormData()
      fd.append('files', f)
      if (folderId) fd.append('folder_id', folderId)
      const xhr = new XMLHttpRequest()
      xhr.open('POST', url)
      xhr.setRequestHeader('Authorization', `Bearer ${token}`)
      xhr.upload.onprogress = (ev) => {
        if (ev.lengthComputable) transfer.updateTask(uid, { percentage: Math.min(99, Math.round((ev.loaded / ev.total) * 100)) })
      }
      const finish = (ok, msg) => {
        transfer.updateTask(uid, ok ? { percentage: 100, status: 'success' } : { status: 'error' })
        if (!ok) ElMessage.error(`「${f.name}」${msg}`)
        resolve()
      }
      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) return finish(true)
        let msg = '上传失败，请重试'
        try { msg = JSON.parse(xhr.responseText)?.message || msg } catch (err) {}
        if (xhr.status === 413) msg = '云盘空间不足，上传被拒绝'
        finish(false, msg)
      }
      xhr.onerror = () => finish(false, '网络错误，上传失败')
      xhr.send(fd)
    })
  }

  dropUploading.value = false
  dropFiles.value = []
  if (transfer.hasFailed.value) {
    ElMessage.warning('拖拽上传结束，部分文件失败，可在传输面板重试')
  } else {
    ElMessage.success(`已上传 ${files.length} 个文件到${drive === 'family' ? '家庭云盘' : '私有云盘'}`)
  }
  // 影视库同步 + 刷新，与普通上传保持一致
  await loadAll()
  scheduleMediaSync()
}

// ---- Preview ----
const handlePreview = (f) => {
  // 单文件播放：清空连播队列
  clearNextCountdown()
  playQueue.value = []
  playIndex.value = -1
  playQueueKey.value = ''
  previewFile.value = f
  previewType.value = fileType(f.file_name)
  previewDialog.value = true
}

const onPreviewClosed = () => {
  clearNextCountdown()
  previewPlayerRef.value?.pause()
  previewFile.value = null
}

// ---- 全屏（横屏）由 VideoPlayer 组件负责，这里只保留按钮入口 ----
const enterVideoFullscreen = async () => {
  if (!previewPlayerRef.value) return
  await previewPlayerRef.value.enterFullscreen()
}

const onFullscreenChange = () => {
  const fsEl = document.fullscreenElement || document.webkitFullscreenElement || document.msFullscreenElement
  if (!fsEl) {
    try {
      if (screen.orientation && typeof screen.orientation.unlock === 'function') {
        screen.orientation.unlock()
      }
    } catch (e) {}
  }
}

// ---- Download ----
/** 兜底：交给浏览器原生下载（走下载列表，无实时进度，但不会把页面内存撑爆） */
const nativeDownload = (url, filename) => {
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
}

const handleDownload = async (f) => {
  if (!f) return
  const token = localStorage.getItem('token') || ''
  const url = withPtoken(`/api/cloud/file/${f.id}/download?token=${encodeURIComponent(token)}`, f)

  // 安卓端走原生下载（系统下载器自带通知进度）
  if (window.Android && window.Android.download) {
    window.Android.download(`${window.location.origin}${url}`, f.file_name)
    return
  }

  // 网页端：fetch 流式下载，实时显示进度
  const ok = await transfer.downloadFile({
    url,
    filename: f.file_name,
    expectedSize: f.file_size || 0,
    nativeFallback: () => {
      nativeDownload(url, f.file_name)
      ElMessage.success('文件较大，已交给浏览器下载，请在下载列表查看进度')
    }
  })
  if (!ok) ElMessage.error(`「${f.file_name}」下载失败，请重试`)
}

// ---- 影视合集整体打包下载 ----
// 大包不再一律踢给浏览器：支持流式落盘的浏览器（桌面 Chrome/Edge）会边下边写盘，
// 进度面板照样显示；只有既不支持流式落盘、包又大到塞不进内存时才退回原生下载。
const zippingKey = ref('')

const seriesZip = (g) => {
  const token = localStorage.getItem('token') || ''
  const ids = g.episodes.map((e) => e.id).join(',')
  const name = g.season && Number(g.season) > 1 ? `${g.title} 第${g.season}季` : g.title
  // 隐私合集（prv_ 前缀）：zip 打包出口要求携带隐私解锁凭据
  const pt = String(g.key || '').startsWith('prv_') ? `&ptoken=${encodeURIComponent(ptoken.value)}` : ''
  return {
    name,
    url: `/api/media/download-zip?ids=${ids}&name=${encodeURIComponent(name)}&token=${encodeURIComponent(token)}${pt}`
  }
}

const downloadSeries = async (g) => {
  if (!g?.episodes?.length) return
  const total = g.total_size || g.episodes.reduce((s, e) => s + (e.file_size || 0), 0)
  try {
    await ElMessageBox.confirm(
      `将把「${g.title}」的 ${g.episodes.length} 个视频（约 ${formatSize(total)}）打包成一个压缩包下载。打包与下载进度都会显示在传输面板上，请耐心等待。`,
      '下载整个合集',
      { confirmButtonText: '开始下载', cancelButtonText: '取消', type: 'info' }
    )
  } catch (e) {
    return
  }

  const { name, url } = seriesZip(g)
  const filename = `${name}.zip`

  // 安卓端：交给系统下载器，通知栏自带进度，也不占 App 内存
  if (window.Android && window.Android.download) {
    window.Android.download(`${window.location.origin}${url}`, filename)
    ElMessage.success('已交给系统下载器，可在通知栏查看进度')
    return
  }

  // 浏览器支持「边下边存」：直接流式下载，进度完整、内存不涨
  if (transfer.canStreamToDisk()) {
    zippingKey.value = g.key
    const ok = await transfer.downloadFile({ url, filename, expectedSize: total })
    zippingKey.value = ''
    if (!ok) ElMessage.error('合集下载失败，请重试')
    return
  }

  // 不支持的浏览器（http 内网、Safari、安卓 WebView）：改走服务端预打包，
  // 先看到打包进度，打完再下载成品 —— 既不会「点了就完事」，也不会撑爆内存
  zippingKey.value = g.key
  await downloadSeriesByJob(g)
  zippingKey.value = ''
}

// 超过这个体积就不再往浏览器内存里塞，打包完成后交给浏览器原生下载
const MEMORY_SAFE = 800 * 1024 * 1024
// 进行中的服务端打包任务：关页面/刷新时要通知服务端把临时包删掉
const zipJobIds = new Set()

/** 服务端预打包 + 轮询进度 + 下载成品 */
const downloadSeriesByJob = async (g) => {
  const ids = g.episodes.map((e) => e.id).join(',')
  const name = g.season && Number(g.season) > 1 ? `${g.title} 第${g.season}季` : g.title
  const isPrivacyGroup = String(g.key || '').startsWith('prv_')

  let res
  try {
    res = await mediaApi.prepareZip({ ids, name, ptoken: isPrivacyGroup ? ptoken.value : undefined })
  } catch (e) {
    ElMessage.error('打包失败：' + (e?.response?.data?.message || e?.message || '请重试'))
    return
  }
  const jobId = res.data.jobId
  const filename = res.data.name || `${name}.zip`

  const uid = transfer.addTask({ name: filename, size: res.data.total || 0 })
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

  // 取消：通知服务端停手并删掉临时包，不留残file
  const killJob = () => {
    mediaApi.cancelZip(jobId).catch(() => {})
    zipJobIds.delete(jobId)
  }
  zipJobIds.add(jobId)
  transfer.registerController(uid, null, killJob)

  let finished = null
  for (let i = 0; i < 900; i++) { // 最多等 6 分钟
    await sleep(400)
    if (transfer.isCancelled(uid)) { killJob(); return }
    let d
    try {
      d = (await mediaApi.zipProgress(jobId)).data
    } catch (e) {
      transfer.updateTask(uid, { status: 'error' })
      ElMessage.error('打包进度查询失败')
      return
    }
    if (d.status === 'error') {
      transfer.updateTask(uid, { status: 'error' })
      ElMessage.error('打包失败：' + (d.error || '请重试'))
      return
    }
    transfer.updateTask(uid, {
      size: d.total || 0,
      received: d.written || 0,
      percentage: d.total ? Math.min(99, Math.round((d.written / d.total) * 100)) : 0
    })
    if (d.status === 'done') { finished = d; break }
  }
  if (!finished) {
    transfer.updateTask(uid, { status: 'error' })
    ElMessage.error('打包超时，请重试')
    return
  }

  const token = localStorage.getItem('token') || ''
  const fileUrl = `/api/media/zip-file?jobId=${jobId}&token=${encodeURIComponent(token)}`
  const zipSize = finished.total || 0

  // 体积可控就接着在同一个任务上显示下载进度，否则交给浏览器下载列表
  if (zipSize <= MEMORY_SAFE) {
    const ok = await transfer.downloadFile({
      url: fileUrl,
      filename,
      expectedSize: zipSize,
      taskUid: uid,
      onCancel: killJob
    })
    if (!ok) ElMessage.error('下载失败，请重试')
    return
  }
  nativeDownload(fileUrl, filename)
  transfer.updateTask(uid, { percentage: 100, status: 'success' })
  ElMessage.success('打包完成，已开始下载，可在浏览器下载列表查看进度')
}

/** 传输面板上的「取消」按钮 */
const onCancelTask = (uid) => {
  transfer.cancelTask(uid)
  ElMessage.info('已取消，服务端缓存的临时文件会一并清理')
}

/**
 * 关页面 / 刷新时不放过服务端的临时包。
 * sendBeacon 在页面卸载阶段仍能可靠发出，比 fetch 更适合做这种「最后一枪」。
 */
const flushZipJobs = () => {
  if (!zipJobIds.size) return
  const token = localStorage.getItem('token') || ''
  for (const jobId of zipJobIds) {
    const body = new Blob([JSON.stringify({ jobId })], { type: 'application/json' })
    if (navigator.sendBeacon) {
      navigator.sendBeacon(`/api/media/cancel-zip?token=${encodeURIComponent(token)}`, body)
    } else {
      mediaApi.cancelZip(jobId).catch(() => {})
    }
  }
  zipJobIds.clear()
}

// ---- Rename file ----
const renameDialog = ref(false)
const renameTarget = ref(null)
const renameInput = ref('')
const renameExt = ref('')
const renameLoading = ref(false)

const openRenameDialog = (f) => {
  if (!f) return
  renameTarget.value = f
  const m = String(f.file_name || '').match(/\.[^.\\/]+$/)
  renameExt.value = m ? m[0] : ''
  renameInput.value = m ? f.file_name.slice(0, f.file_name.length - m[0].length) : f.file_name
  renameDialog.value = true
}

const handleRename = async () => {
  const name = renameInput.value.trim()
  if (!name) {
    ElMessage.warning('请输入文件名')
    return
  }
  if (!renameTarget.value) return
  renameLoading.value = true
  try {
    await cloud.renameFile(renameTarget.value.id, name)
    ElMessage.success('已重命名')
    renameDialog.value = false
    if (privateView.value === 'privacy') {
      await loadPrivacy()
    } else {
      await loadAll()
      // 影视库按新名字重新分集（改名后可能并入别的作品）
      if (privateView.value === 'media') await loadMedia({ silent: true })
      else mediaSig.value = ''
      scheduleMediaSync(200)
    }
  } catch (e) {
    ElMessage.error(e?.response?.data?.message || '重命名失败')
  } finally {
    renameLoading.value = false
  }
}

// ---- Delete file ----
const handleDelete = async (f) => {
  try {
    await ElMessageBox.confirm(`确定删除「${f.file_name}」吗？此操作不可恢复。`, '删除文件', {
      type: 'warning',
      confirmButtonText: '删除',
      cancelButtonText: '取消',
      confirmButtonClass: 'el-button--danger'
    })
  } catch {
    return
  }
  await cloud.remove(f.id)
  ElMessage.success('已删除')
  if (privateView.value === 'privacy') await loadPrivacy()
  else loadAll()
  scheduleMediaSync(300)
}

const handleScan = async () => {
  try {
    const res = await cloud.scan()
    ElMessage.success(res.message || '扫描完成')
    loadAll()
  } catch (e) {}
}

// 已在云盘页面时，再从首页快捷入口点进来也要能切到对应标签（组件被复用，不会重建）
watch(() => route.query.tab, (v) => {
  const target = v === 'family' ? 'family' : 'private'
  if (activeTab.value !== target) {
    activeTab.value = target
    onTabChange()
  }
})

// 外部用 ?view=media / ?view=privacy 进入时（首页快捷入口 / 播放页返回）直接落到对应视图
watch(() => route.query.view, (v) => {
  if (activeTab.value !== 'private') return
  const target = v === 'media' ? 'media' : v === 'files' ? 'files' : v === 'privacy' ? 'privacy' : null
  if (target && privateView.value !== target) switchPrivateView(target, false)
})

// 隐私云盘子视图跟随 URL（从隐私播放页返回时带 ptab=media）
watch(() => route.query.ptab, (v) => {
  if (privateView.value !== 'privacy') return
  const target = v === 'media' ? 'media' : 'files'
  if (privacyTab.value !== target) switchPrivacyTab(target)
})

onMounted(() => {
  loadAll().then(async () => {
    // 列表渲染完了通知外层：可以写回上次的滚动位置了
    await nextTick()
    window.dispatchEvent(new Event('page-content-ready'))
  })
  // 从播放页返回时可能直接落在影视视图，补上只在该视图下才需要的初始化
  if (privateView.value === 'media') {
    loadMediaFolders()
    startMediaPolling()
  } else if (privateView.value === 'privacy') {
    // 恢复到隐私视图：凭据还在有效期内就直接进，过期/首次则弹密码框
    // 注意 privacyTab 初始值固定是 'files'，从隐私播放页返回时 URL 带 ptab=media，
    // 必须在这里恢复，否则会落回文件视图（组件重挂载，ptab 的 watch 不会触发）
    if (String(route.query.ptab || '') === 'media') privacyTab.value = 'media'
    if (privacyToken.alive()) loadPrivacy()
    else ensurePrivacyEnter(false)
  }
  // 云端任何文件变动（本人或其他成员上传/删除/移动）都会实时同步影视库
  onEvent('cloud', () => {
    loadAll()
    scheduleMediaSync(400)
  })
  window.addEventListener('beforeunload', beforeUnloadHandler)
  document.addEventListener('fullscreenchange', onFullscreenChange)
  document.addEventListener('webkitfullscreenchange', onFullscreenChange)
})

onUnmounted(() => {
  clearNextCountdown()
  flushZipJobs()   // 离开云盘页也要收尾，别把临时包落在服务端
  if (mediaSyncTimer) clearTimeout(mediaSyncTimer)
  stopMediaPolling()
  window.removeEventListener('beforeunload', beforeUnloadHandler)
  document.removeEventListener('fullscreenchange', onFullscreenChange)
  document.removeEventListener('webkitfullscreenchange', onFullscreenChange)
})
</script>

<style scoped lang="scss">
.page-container { padding: 20px 24px; max-width: 1100px; margin: 0 auto; }
.page-header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 16px;
  h2 { margin: 0; font-size: 22px; }
  .header-actions { display: flex; gap: 10px; }
}
.tip { margin-bottom: 16px; }
.cloud-tabs { margin-top: 4px; }
.usage-card {
  background: var(--bg-elevated); border-radius: var(--radius-md); padding: 16px 20px; box-shadow: var(--shadow-2); margin-bottom: 16px;
  .usage-row { display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;
    .usage-num { font-weight: 600; color: var(--text-1); }
  }
  .usage-sub { margin-top: 8px; font-size: 12px; color: var(--text-3); }
}

/* 面包屑 */
.breadcrumb-bar {
  background: var(--bg-elevated); border-radius: var(--radius-sm); padding: 10px 16px; margin-bottom: 12px; box-shadow: var(--shadow-1);
  .crumb-link { cursor: pointer; color: var(--family-primary); &:hover { text-decoration: underline; } }
}

.upload-bar { display: flex; align-items: center; gap: 12px; margin-bottom: 16px; flex-wrap: wrap;
  .upload-hint { font-size: 12px; color: var(--text-3); }
}

/* 网格卡片布局 */
.file-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(160px, 1fr)); gap: 14px; }
.file-card {
  background: var(--bg-elevated); border-radius: var(--radius-md); overflow: hidden; box-shadow: var(--shadow-1);
  transition: all 0.2s; display: flex; flex-direction: column;
  &:hover { box-shadow: var(--shadow-2); transform: translateY(-2px); }
}
.folder-card { cursor: pointer; }
.folder-thumb {
  display: flex; align-items: center; justify-content: center; background: var(--el-color-warning-light-9);
}
.card-thumb {
  position: relative; height: 130px; background: var(--bg-page); cursor: pointer; overflow: hidden;
  display: flex; align-items: center; justify-content: center;
  img, video { width: 100%; height: 100%; object-fit: cover; }
  .play-overlay {
    position: absolute; inset: 0; display: flex; align-items: center; justify-content: center;
    background: rgba(0,0,0,0.3); color: #fff; transition: background 0.2s;
    &:hover { background: rgba(0,0,0,0.45); }
  }
  .file-icon-box { display: flex; flex-direction: column; align-items: center; gap: 6px; }
  .ext-badge { font-size: 11px; color: var(--text-3); font-weight: 600; }
}
.card-info { padding: 8px 10px; flex: 1;
  .card-name { font-size: 13px; color: var(--text-1); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .card-meta { font-size: 11px; color: var(--text-3); margin-top: 2px; }
}
// 按钮平分宽度：卡片变窄时也放得下 4 个按钮。
// 之前用 flex-end + 卡片 overflow:hidden，按钮一多就把最左边的「下载」挤到边界外裁掉了。
.card-actions {
  display: flex; justify-content: space-between; gap: 0; padding: 0 2px 6px;
  :deep(.el-button) { flex: 1 1 0; min-width: 0; padding-left: 2px; padding-right: 2px; }
  :deep(.el-button + .el-button) { margin-left: 0; }
}

/* 拖拽上传遮罩：盖住整页，视觉提示「松手选择位置」 */
.drop-mask {
  position: fixed; inset: 0; z-index: 2000;
  background: color-mix(in srgb, var(--primary) 18%, transparent);
  backdrop-filter: blur(2px);
  display: flex; align-items: center; justify-content: center;
  pointer-events: none; /* 不拦截 drop，事件仍冒泡到页面根节点 */
}
.drop-hint {
  display: flex; flex-direction: column; align-items: center; gap: var(--sp-3);
  padding: var(--sp-7) var(--sp-8);
  border: 2px dashed var(--primary);
  border-radius: var(--radius-lg);
  background: var(--bg-elevated);
  color: var(--primary);
  box-shadow: var(--shadow-3);
  p { font-size: 16px; font-weight: 600; }
}

.drop-summary {
  margin-bottom: var(--sp-3);
  color: var(--text-2);
  b { color: var(--primary); }
}

/* 预览弹窗 */
.preview-wrap {
  display: flex; justify-content: center; align-items: center; min-height: 300px;
  img { max-width: 100%; max-height: 70vh; border-radius: var(--radius-sm); }
  video { max-width: 100%; max-height: 70vh; border-radius: var(--radius-sm); }
}
.video-preview-box {
  display: flex; flex-direction: column; align-items: center; gap: 12px; width: 100%;
  position: relative;
  video { width: 100%; background: #000; }
  video:fullscreen { width: 100vw; height: 100vh; max-height: none; object-fit: contain; border-radius: 0; }
  video:-webkit-full-screen { width: 100vw; height: 100vh; max-height: none; object-fit: contain; border-radius: 0; }
  .video-preview-actions {
    display: flex; justify-content: center; align-items: center; flex-wrap: wrap; gap: 10px;
    .vpa-ep { font-size: 12px; color: var(--text-3); }
    .vpa-switch {
      display: inline-flex; align-items: center; gap: 6px;
      font-size: 13px; color: var(--text-2);
    }
  }
}
/* 自动连播下一集倒计时 */
.next-ep-tip {
  position: absolute; right: 12px; top: 12px; z-index: 12;
  display: flex; flex-direction: column; align-items: flex-end; gap: 8px;
  padding: 10px 12px; border-radius: var(--radius-md);
  background: rgba(0, 0, 0, 0.66); color: #fff;
  .net-text { font-size: 14px; font-weight: 600; }
  .net-actions { display: flex; gap: 6px; }
}
/* 滑动快进/快退提示 */
.seek-hint {
  position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%);
  display: flex; flex-direction: column; align-items: center; gap: 8px;
  pointer-events: none; z-index: 10;
  .seek-hint-text {
    font-size: 20px; font-weight: 700; color: #fff;
    background: rgba(0, 0, 0, 0.62); padding: 6px 16px; border-radius: 999px;
    white-space: nowrap;
  }
  .seek-hint-bar {
    width: 200px; height: 5px; border-radius: 999px; background: rgba(255, 255, 255, 0.28); overflow: hidden;
    .seek-hint-fill { height: 100%; background: var(--family-primary); border-radius: 999px; transition: width 0.08s linear; }
  }
}
.seek-fade-enter-active, .seek-fade-leave-active { transition: opacity 0.15s ease; }
.seek-fade-enter-from, .seek-fade-leave-to { opacity: 0; }
.preview-unsupported { display: flex; flex-direction: column; align-items: center; gap: 12px; padding: 40px;
  p { color: var(--text-3); font-size: 14px; margin: 0; }
}

/* 移动弹窗 */
.move-dialog-body {
  .move-file-name { font-size: 13px; color: var(--text-2); margin-bottom: 12px; word-break: break-all; }
}

/* 配额弹窗 */
.quota-dialog-body {
  .move-file-name { font-size: 13px; color: var(--text-2); margin-bottom: 12px; word-break: break-all; }
  .quota-hint { margin-top: 10px; font-size: 12px; color: var(--text-3); line-height: 1.6; }
}

.drives-table { margin-top: 24px;
  h3 { font-size: 16px; margin-bottom: 12px; }
}

@media (max-width: 768px) {
  .page-container { padding: 12px; }
  .usage-card { padding: 12px 14px; }
  .file-grid { grid-template-columns: repeat(2, 1fr); gap: 10px; }
  .card-thumb, .folder-thumb { height: 110px; }
  .media-toolbar { flex-direction: column; align-items: stretch; gap: 8px; }
  /* 触控目标：卡片内 4 个操作按钮平分一行，宽度够，缺的是高度 */
  .card-actions :deep(.el-button) { min-height: 44px; }
}

/* ================= 影视模块（自动分集） ================= */
.view-switch { margin: 12px 0 4px; }

.media-toolbar {
  display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin: 12px 0 6px;
  .mt-label { font-size: 13px; color: var(--text-2); }
  .mt-stats { font-size: 12px; color: var(--text-3); }
  .mt-sync { display: inline-flex; align-items: center; gap: 6px; font-size: 13px; color: var(--text-2); }
}
.mt-hint { font-size: 12px; color: var(--text-3); line-height: 1.6; margin-bottom: 12px; }

.media-grid {
  display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 14px;
}
.series-card {
  background: var(--bg-elevated); border: 1px solid var(--bg-subtle); border-radius: var(--radius-md); overflow: hidden;
  cursor: pointer; transition: box-shadow .2s, transform .2s;
  &:hover { box-shadow: var(--shadow-2); transform: translateY(-2px); }
  .series-poster {
    position: relative; height: 116px; background: var(--bg-page); overflow: hidden;
    display: flex; align-items: center; justify-content: center;
    // 封面由 CloudVideoThumb 渲染，scoped 样式需穿透到子组件内部
    :deep(img), :deep(video) { width: 100%; height: 100%; object-fit: cover; display: block; }
    .series-count {
      position: absolute; right: 6px; bottom: 6px; background: rgba(0, 0, 0, .6);
      color: #fff; font-size: 12px; padding: 1px 7px; border-radius: var(--radius-md);
    }
    // 播放角标：点卡片整张进播放页
    .series-play {
      position: absolute; inset: 0; display: flex; align-items: center; justify-content: center;
      color: rgba(255, 255, 255, .92); background: rgba(0, 0, 0, .25);
      opacity: 0; transition: opacity .18s; pointer-events: none;
    }
    .series-resume {
      position: absolute; left: 6px; top: 6px; background: rgba(74, 124, 255, .92);
      color: #fff; font-size: 11px; padding: 2px 8px; border-radius: var(--radius-md);
    }
  }
  // 注意：必须写 & 让 SCSS 正确嵌套，否则会编译成 .series-card .series-card:hover
  &:hover .series-play { opacity: 1; }
  // 触摸屏没有 hover，常显一个半透明角标，提示点了就直接播
  @media (hover: none) { .series-play { opacity: .55; } }
  .series-info { padding: 8px 10px 10px; }
  .series-title {
    font-size: 14px; font-weight: 600; color: var(--text-1); line-height: 1.4; margin-bottom: 6px;
    display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
  }
  .series-meta {
    display: flex; align-items: center; gap: 6px; font-size: 12px; color: var(--text-3); margin-bottom: 4px;
  }
  .series-sub {
    font-size: 11px; color: var(--text-3); margin-bottom: 4px;
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  }
  // 底部按钮行：必须 flex，否则按钮多了会换行把「更多」挤到第二行
  .series-foot {
    display: flex; align-items: center; gap: 5px;
    :deep(.el-button--small) { height: 24px; padding: 0 6px; font-size: 11px; border-radius: 4px; }
    // 下载 / 导出 平分剩余宽度，「更多」保持窄条
    :deep(.sd-dl) { flex: 1 1 0; min-width: 0; padding: 0 4px; }
    > :deep(.el-dropdown) { flex: none; }
    .sd-more { width: 24px; padding: 0; }
    :deep(.el-tag) { height: 17px; padding: 0 5px; font-size: 10px; line-height: 15px; }
  }
}

/* ---------- 手机端影视卡片：仿 B站 App 两栏样式 ---------- */
@media (max-width: 768px) {
  // 长提示在手机上太占地方，收起来
  .mt-hint { display: none; }

  .media-toolbar {
    flex-direction: row; flex-wrap: wrap; align-items: center; gap: 8px;
    .mt-label { display: none; }
    :deep(.el-select) { flex: 1 1 100%; }
    .mt-stats { flex: 1 1 auto; font-size: 11px; line-height: 1.4; }
  }

  .media-grid {
    grid-template-columns: repeat(2, 1fr);
    gap: 10px;
  }

  .series-card {
    // B站卡片是「无边框 + 圆角封面 + 文字直接铺在下方」
    border: none; border-radius: 0; background: transparent; box-shadow: none;
    &:hover { box-shadow: none; transform: none; }
    &:active { transform: scale(.97); }

    .series-poster {
      height: auto; aspect-ratio: 16 / 9; border-radius: var(--radius-sm);
      background: var(--bg-subtle);
      .series-count {
        right: 6px; bottom: 6px; left: auto; top: auto;
        background: rgba(0, 0, 0, .55); color: #fff;
        font-size: 11px; padding: 1px 6px; border-radius: 4px;
      }
      .series-resume {
        left: 6px; top: 6px; background: var(--primary-fill); color: #fff;
        font-size: 11px; padding: 2px 7px; border-radius: 4px;
      }
      // B站卡片没有中央大播放角标，去掉以免挡住小封面
      .series-play { display: none; }
    }

    .series-info { padding: 6px 2px 0; }
    .series-title {
      // B站标题是常规字重的深灰字，不是加粗
      font-size: 13px; font-weight: 400; color: var(--text-1);
      line-height: 1.35; margin-bottom: 3px;
    }
    .series-meta {
      gap: 4px; margin-bottom: 2px; font-size: 11px; color: var(--text-3);
      :deep(.el-tag) {
        height: 17px; padding: 0 5px; font-size: 10px;
        line-height: 15px; border-radius: 3px;
      }
    }
    .series-sub { font-size: 11px; color: var(--text-3); margin-bottom: 5px; }

    .series-foot {
      display: flex; align-items: center; gap: 5px;
      :deep(.el-tag) {
        height: 17px; padding: 0 5px; font-size: 10px; line-height: 15px;
      }
      :deep(.el-button--small) {
        height: 24px; padding: 0 7px; font-size: 11px; border-radius: 4px;
      }
      // 播放页里有完整选集面板，卡片上省掉这个按钮给下载腾地方
      .sd-pick { display: none; }
      // 卡片底部按钮平分剩余宽度，「更多」保持窄条，避免被挤到第二行
      :deep(.sd-dl) { flex: 1 1 0; min-width: 0; padding: 0 4px; }
      > :deep(.el-dropdown) { flex: none; }
      .sd-more { width: 24px; padding: 0; }
    }
  }
}

/* 未识别分组 */
/* 重命名弹窗 */
.rename-body {
  .rename-current {
    margin: 0 0 10px; font-size: 13px; color: var(--text-2);
    word-break: break-all;
  }
  .rename-hint { margin-top: 8px; font-size: 12px; color: var(--text-3); line-height: 1.6; }
}

/* 剧集弹窗 */
.series-dialog {
  .series-foot { display: flex; align-items: center; justify-content: space-between; gap: 6px; margin-top: 2px; }
  .sd-head { display: flex; align-items: center; gap: 10px; margin-bottom: 10px; flex-wrap: wrap; }
  .sd-head-text { font-size: 13px; color: var(--text-3); }
  .sd-list { max-height: 58vh; overflow-y: auto; border-top: 1px solid var(--bg-page); }
  .sd-item {
    display: flex; align-items: center; gap: 8px; padding: 8px 4px; border-bottom: 1px solid var(--bg-page);
    &:last-child { border-bottom: none; }
    &:hover { background: var(--bg-page); }
    .ep-num {
      flex-shrink: 0; min-width: 56px; font-size: 12px; font-weight: 600; color: var(--family-primary);
    }
    .sd-name { flex: 1; font-size: 13px; color: var(--text-1); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .sd-size { font-size: 12px; color: var(--text-3); white-space: nowrap; }
  }
}

/* ---------- 隐私影视空间 ---------- */
.privacy-toolbar {
  .flex-sp { flex: 1; }
  :deep(.el-tag) { display: inline-flex; align-items: center; gap: 3px; }
}

.privacy-files {
  margin-top: 20px;
  background: var(--bg-elevated); border: 1px solid var(--bg-subtle); border-radius: var(--radius-md); padding: 14px 16px;
  .pf-head {
    display: flex; align-items: baseline; gap: 10px; margin-bottom: 10px;
    h3 { margin: 0; font-size: 15px; color: var(--text-1); }
    .pf-hint { font-size: 12px; color: var(--text-3); }
  }
  .pf-list { display: flex; flex-direction: column; }
  .pf-item {
    display: flex; align-items: center; gap: 10px;
    padding: 8px 6px; border-bottom: 1px solid var(--bg-page);
    &:last-child { border-bottom: none; }
    &:hover { background: var(--primary-soft); }
    .pf-name { flex: 1; min-width: 0; font-size: 13px; color: var(--text-1);
      white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .pf-size { flex: none; font-size: 12px; color: var(--text-3); width: 76px; text-align: right; }
  }
}

/* ---------- 隐私密码 / 导入对话框 ---------- */
.pwd-mismatch { font-size: 12px; color: var(--danger); margin-top: 4px; width: 200px; }

.import-list {
  max-height: 380px; overflow-y: auto; padding-right: 4px;
  .import-group-path {
    font-size: 12px; color: var(--text-3); background: var(--bg-page);
    padding: 4px 10px; border-radius: 4px; margin: 8px 0 4px;
  }
  .import-item {
    padding: 3px 4px; border-radius: 6px;
    &:hover { background: var(--bg-page); }
    .ii-title { font-size: 13px; color: var(--text-1); }
    .ii-meta { font-size: 12px; color: var(--text-3); margin-left: 8px; }
  }
}
.import-count { font-size: 12px; color: var(--text-3); margin-right: 12px; }

/* ---------- 批量管理 ---------- */
.batch-bar {
  display: flex; align-items: center; gap: 14px; flex-wrap: wrap;
  background: var(--el-color-warning-light-9); border: 1px solid var(--el-color-warning-light-9); border-radius: var(--radius-sm);
  padding: 8px 14px; margin-bottom: 12px;
  .batch-count { font-size: 13px; color: var(--accent-warm); font-weight: 600; }
  .batch-hint { font-size: 12px; color: var(--text-3); }
}
.sel-check {
  position: absolute; top: 8px; left: 8px; z-index: 3;
  background: rgba(255, 255, 255, 0.92); border-radius: 6px;
  padding: 3px 5px; box-shadow: var(--shadow-1);
}
.sel-check:not(.card-sel) { position: static; box-shadow: none; background: transparent; padding: 0; }
.pf-item.sel-active { background: var(--el-color-warning-light-9); }
.series-card.sel-active { outline: 2px solid var(--accent-warm); outline-offset: -2px; }
.file-card.sel-active { outline: 2px solid var(--accent-warm); outline-offset: -2px; }
.sd-more { padding: 5px 6px; }

/* ---------- 收进合集 / 管理分集对话框 ---------- */
.col-body {
  .rename-hint { margin-top: 10px; }
}
.manage-body {
  .mg-list { max-height: 420px; overflow-y: auto; padding-right: 4px; }
  .mg-item {
    display: flex; align-items: center; gap: 10px;
    padding: 7px 6px; border-bottom: 1px solid var(--bg-page);
    &:last-child { border-bottom: none; }
    &:hover { background: var(--primary-soft); }
    .sd-name { flex: 1; min-width: 0; font-size: 13px; color: var(--text-1);
      white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .sd-size { flex: none; font-size: 12px; color: var(--text-3); width: 76px; text-align: right; }
  }
}

</style>
