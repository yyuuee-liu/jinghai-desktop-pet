# CharacterPackage v1

角色包是可迁移的 JSON manifest。导入时应用会校验版本、ID、人格、提醒策略和动画状态；用户数据、私有记忆、模型密钥不会被打包。

```text
character-package/
  manifest.json
  assets/
    portrait.png
    layers/
      back-hair.png
      body.png
      face.png
      eyes-open.png
      eyes-closed.png
      mouth-neutral.png
      mouth-talk.png
      front-hair.png
```

关键字段：

- `schemaVersion`: 当前为 `1`
- `id`, `name`, `color`, `avatar`: 基础显示信息
- `persona`: 性格、语气、关系定位和示例对白
- `coachingPolicy`: 各类提醒的间隔、表达强度和跟进方式
- `animations`: 可用动画状态名
- `unlockRules`: 信赖等级对应的动作、对白与事件
- `relationships`: 与其他 OC 的固定关系边

应用只接受声明过的动画和资源路径。未来自动拆图任务会输出同样的目录结构，并通过 `CharacterGenerationJob` 状态机接入。
