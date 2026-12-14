'use strict';
// Live2D for the gallery: draws a model from the live2dCDN repository with PIXI and
// pixi-live2d-display, and makes it answer taps and drags the way Azur Lane's main screen
// does. The rules are a port of the game's scripts (view/ship/live2d.lua and live2ddrag.lua,
// view/newmain/view/painting/mainbasepainting.lua and gamecfg/assistantinfo.lua in
// AzurLaneTools/AzurLaneLuaScripts), driven by the skin's rows of the game's ship_l2d table,
// which build_site.py writes to data/l2d/<model>.json.
//
// app.js loads this file, and the libraries before it, the first time a model is opened.
(() => {
  const PRIORITY = { NONE: 0, IDLE: 1, NORMAL: 2, FORCE: 3 };
  // action_trigger.type
  const T = {
    TIME: 1, CLICK: 2, DOWN: 3, RELATION_XY: 4, RELATION_IDLE: 5, CLICK_MANY: 6, LISTENER: 7, DOWN_TOUCH: 8,
    CLICK_PARAMETER: 9, ANIMATION_PLAY: 10, CLICK_RANGE: 11, EXTEND_RULE: 12, WITH_PARAMETER_MOVE: 13, MOVE_DOWN_UP: 14,
  };
  // what the drags are told about (listener_data.type)
  const ON = { PLAY: 1, DRAG_CLICK: 2, CHANGE_IDLE: 3, PARAMETER: 4, DOWN: 5, XY_TRIGGER: 6, DRAG_TRIGGER: 7 };
  const NOTICES = new Set(Object.values(ON));
  // relation_parameter.list[].type
  const REL = { DRAG_X: 101, DRAG_Y: 102, ACTION_INDEX: 103, IDLE: 104 };
  const TOUCH_PARTS = ['TouchSpecial', 'TouchHead', 'TouchBody'];   // the game's assistantTouchParts
  const AUTO_EVENT = 30;           // seconds without a tap before the ship says something
  const GAME_HEIGHT = 1080;        // drag offsets are in screen pixels of the game

  const now = () => performance.now() / 1000;
  const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
  const list = (v) => (Array.isArray(v) ? v : []);
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const pick = (v) => (Array.isArray(v) ? v[Math.floor(Math.random() * v.length)] : v);
  const idleGroup = (index) => (index ? `idle${index}` : 'idle');

  // Unity's Mathf.SmoothDamp
  function smoothDamp(current, target, velocity, time, dt) {
    time = Math.max(0.0001, time);
    const omega = 2 / time;
    const x = omega * dt;
    const exp = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
    const change = current - target;
    const temp = (velocity + omega * change) * dt;
    let out = target + (change + temp) * exp;
    velocity = (velocity - omega * temp) * exp;
    if ((target - current > 0) === (out > target)) {
      out = target;
      velocity = 0;
    }
    return [out, velocity];
  }

  // ---------- one row of ship_l2d: a touch region and the parameter it moves ----------
  class Drag {
    constructor(row, char) {
      this.c = char;
      this.id = row.id;
      this.part = row.draw_able_name || '';
      this.param = row.parameter || '';
      this.mode = row.mode || 1;
      this.start = row.start_value || 0;
      this.range = Array.isArray(row.range) && row.range.length >= 2 ? row.range : [0, 0];
      this.offsetX = row.offset_x || null;
      this.offsetY = row.offset_y || null;
      this.smooth = (row.smooth || 0) / 1000;
      this.smoothRevert = (row.revert_smooth || 0) / 1000;
      this.revert = row.revert || 0;
      this.ignoreReact = row.ignore_react === 1;
      this.ignoreAction = row.ignore_action === 1;
      this.direct = row.drag_direct || 0;
      this.abs = row.range_abs === 1;
      this.parts = obj(row.parts_data).parts ? row.parts_data : null;
      this.at = obj(row.action_trigger);
      this.ata = obj(row.action_trigger_active);
      this.reactX = row.react_pos_x || null;
      this.reactY = row.react_pos_y || null;
      this.relationFlag = !!obj(row.relation_parameter).list;
      this.relations = [];
      this.limit = row.limit_time > 0 ? row.limit_time : 1;
      this.listener = obj(row.listener_data);
      const cond = obj(row.react_condition);
      this.idleOn = list(cond.idle_on);
      this.idleOff = list(cond.idle_off);
      const revertIdle = row.revert_idle_index;
      this.revertIdle = Array.isArray(revertIdle) ? revertIdle : revertIdle !== undefined && Number(revertIdle) === 1;
      this.revertAction = row.revert_action_index === 1;
      this.saveFlag = row.save_parameter !== -1;

      this.active = false;
      this.value = this.from = this.target = this.start;
      this.elapsed = 0;
      this.smoothTime = this.smooth;
      this.down = { x: 0, y: 0 };
      this.up = { x: 0, y: 0 };
      this.downTime = this.upTime = 0;
      this.nextTriggerTime = 0;
      this.triggerTime = 0;
      this.idle = 0;
      this.listIndex = 1;
      this.dragX = this.dragY = this.dragTargetX = this.dragTargetY = this.start;
      this.rangeSpan = this.range[1] - this.range[0];
      this.extendFlag = false;
      this.comOn = true;
      this.reactFlag = false;
      this.loadStep = true;
      this.able = false;
      this.updateFlag = false;
      this.triggering = false;
      this.playing = false;
      this.playName = '';
      this.ignoreReactNow = false;
      this.lastActive = false;
    }

    fix(v, range = this.range, abs = this.abs, direct = this.direct) {
      if (v < 0 && direct === 1) v = 0;
      else if (v > 0 && direct === 2) v = 0;
      if (abs) v = Math.abs(v);
      return clamp(v, range[0], range[1]);
    }

    setTarget(v) {
      this.elapsed = 0;
      this.from = this.target;
      this.target = v;
    }

    // ---- events from the character ----
    onListener(type, data) {
      if (type === ON.DRAG_CLICK) {
        if (list(this.at.click_cd).includes(data.draw_able_name)) this.nextTriggerTime = this.limit;
      } else if (type === ON.PLAY) {
        this.nextTriggerTime = Math.min(this.limit, 0.2);
      }
      if (!this.listener.type || this.listener.type !== type) return;
      const name = type === ON.PLAY ? data.action : type === ON.DRAG_CLICK ? data.draw_able_name
        : type === ON.CHANGE_IDLE ? data.idle : null;
      let changed = false;
      if (name != null) {
        for (const entry of list(this.listener.change)) {
          if (!list(entry[1]).includes(name)) continue;
          const index = entry.length >= 4 ? entry[3] : 1;
          let v = entry[0] === 1 ? this.target + entry[2] : entry[0] === 2 ? entry[2] : null;
          if (v != null) {
            changed = true;
            v = this.fix(v);
            if (this.at.change_focus === false) this.prepareTarget = v;
            else this.setTarget(v);
          }
          if (index > 0) {
            changed = true;
            this.listIndex = index;
          }
        }
      }
      const apply = list(this.listener.apply);
      if (apply[0] === 1 && changed) {
        const v = this.prepareTarget != null ? this.prepareTarget : this.target;
        let idle = null;
        for (const band of list(apply[1])) if (band[0] <= v && v < band[1]) idle = band[2];
        if (idle != null && this.idle !== idle) this.c.applyActiveData({ id: this.id, activeData: this.ata, idle });
      }
    }

    updateState(s) {
      if (this.idle !== s.idleIndex && (this.revertIdle === true
          || (Array.isArray(this.revertIdle) && this.revertIdle.includes(s.idleIndex)))) {
        this.setTarget(this.start);
        this.dragX = this.dragY = this.dragTargetX = this.dragTargetY = this.start;
      }
      const lastIndex = this.listIndex;
      if (s.isPlaying && s.actionName && list(this.at.reset_index_action).includes(s.actionName)) this.listIndex = 1;
      if (this.revertAction && lastIndex !== this.listIndex) this.setTarget(this.start);
      this.idle = s.idleIndex;
      this.playing = s.isPlaying;
      this.ignoreReactNow = s.ignoreReact;
      this.playName = s.actionName;
      if (!this.playing && this.triggering) this.triggering = false;
      if (this.idleOn.length) this.reactFlag = !this.idleOn.includes(this.idle);
      if (this.idleOff.length) this.reactFlag = this.idleOff.includes(this.idle);
    }

    // ---- pointer ----
    startDrag() {
      if (this.ignoreAction && this.playing) return;
      if (this.active) return;
      this.active = true;
      this.down = { ...this.c.mouse };
      this.downTime = now();
      this.triggerTime = 0;
      if (this.at.type === T.DOWN) this.listIndex = 1;
      this.smoothTime = this.smooth;
    }

    stopDrag() {
      if (!this.active) return;
      this.active = false;
      if (this.revert > 0) {
        this.toStart = this.revert / 1000;
        this.smoothTime = this.smoothRevert;
      }
      this.dragTargetX = this.fix(this.dragX);
      this.dragTargetY = this.fix(this.dragY);
      if (this.at.type === T.DOWN && this.at.last) this.nextTriggerTime = 0;
      this.up = { ...this.c.mouse };
      this.upTime = now();
      this.snapToParts();
      this.save();
    }

    // parts_data: let go between two stops and the value settles on one
    snapToParts() {
      if (!this.parts || !(this.offsetX || this.offsetY || this.at.type === T.DOWN_TOUCH)) return;
      const v = this.target;
      const type = this.parts.type;
      let best = null;
      let gap = Infinity;
      for (const stop of list(this.parts.parts)) {
        const d = Math.abs(v - stop);
        const allowed = type === 2 ? stop <= v : type === 3 ? stop >= v : true;
        if (allowed && d < gap) { gap = d; best = stop; }
      }
      if (best === null) return;
      this.dragTargetX = this.dragTargetY = best;
      this.setTarget(best);
    }

    // ---- an action this region asks for ----
    apply(callback) {
      const at = this.at;
      let active = this.ata;
      let action;
      let focus = false;
      let target = null;
      let targetFocus = false;
      let react;
      const stop = () => { if (at.type !== T.MOVE_DOWN_UP) this.stopDrag(); };
      if (at.action) {
        action = pick(at.action);
        focus = at.focus === 1;
        target = at.target ?? null;
        targetFocus = at.target_focus === 1;
        if (at.circle != null && target != null && target === this.target) target = this.start;
        react = at.react;
        this.triggerAction();
        stop();
      } else if (at.action_list) {
        const entry = obj(at.action_list[this.listIndex - 1]);
        action = pick(entry.action);
        active = list(this.ata.active_list)[this.listIndex - 1] || this.ata;
        focus = entry.focus === 1 || at.focus === 1;
        target = entry.target ?? null;
        targetFocus = entry.target_focus === 1;
        react = entry.react;
        if (action) this.triggerAction();
        if (this.listIndex >= at.action_list.length) {
          this.listIndex = 1;
          stop();
        } else {
          this.listIndex++;
        }
      } else {
        focus = at.focus === 1;
        target = at.target ?? null;
        targetFocus = at.target_focus === 1;
        react = at.react;
        if (at.circle != null && target != null && target === this.target) target = this.start;
        this.triggerAction();
        this.triggering = false;
        stop();
      }
      const idle = active.idle;
      if (idle != null && !active.repeat_flag) {
        if (idle === this.idle || (Array.isArray(idle) && idle.length === 1 && idle[0] === this.idle)) return;
      }
      if (target != null) {
        this.setTarget(target);
        if (targetFocus) this.value = target;
        if (!action) this.revertReset = true;
      }
      if (focus) this.triggering = false;
      this.c.onApply({ id: this.id, action, activeData: active, focus, react, callback });
    }

    triggerAction() {
      this.nextTriggerTime = this.limit;
      this.triggering = true;
    }

    notice(type) {
      this.c.notice(type, { draw_able_name: this.part, parameter_name: this.param, parameter_target: this.target });
    }

    setAble(flag) {
      if (this.able === flag) return;
      this.able = flag;
      this.c.setAble(flag);
    }

    // ---- every frame ----
    step(info, dt) {
      this.reactPos = info.reactPos;
      this.normalTime = info.normalTime;
      this.stateName = info.stateName;
      this.firstActive = !this.lastActive && this.active;
      this.firstStop = this.lastActive && !this.active;
      this.lastActive = this.active;
      this.updateTrigger(dt);
      this.updateFlagFor();
      this.updateDrag();
      this.updateReact();
      this.updateValue(dt);
      this.updateRelations(dt);
      this.checkReset(dt);
      this.loadStep = false;
    }

    updateFlagFor() {
      const type = this.at.type;
      if (type === T.RELATION_IDLE) {
        const removed = this.playing && list(this.at.remove_com_list).includes(this.playName);
        this.updateFlag = !removed;
        this.comOn = !removed;
      } else {
        this.updateFlag = [T.CLICK, T.DOWN_TOUCH, T.LISTENER, T.ANIMATION_PLAY, T.WITH_PARAMETER_MOVE, T.MOVE_DOWN_UP]
          .includes(type);
      }
    }

    updateDrag() {
      if (!this.offsetX && !this.offsetY) return;
      if (this.active) {
        let v = null;
        if (this.offsetX) v = this.dragX = this.dragTargetX + (this.c.mouse.x - this.down.x) / this.offsetX;
        if (this.offsetY) v = this.dragY = this.dragTargetY + (this.c.mouse.y - this.down.y) / this.offsetY;
        if (v !== null) this.setTarget(this.fix(v));
      }
      this.updateFlag = true;
    }

    updateReact() {
      if (!this.reactX && !this.reactY) return;
      if (!this.ignoreReactNow) {
        const v = this.reactX ? this.reactPos.x * this.reactX : this.reactPos.y * this.reactY;
        this.setTarget(this.fix(v));
      }
      this.updateFlag = true;
    }

    updateValue(dt) {
      if (this.delay > 0) {
        this.delay -= dt;
        return;
      }
      if (this.prepareTarget != null && !this.playing) {
        this.setTarget(this.prepareTarget);
        this.prepareTarget = null;
      }
      if (!this.updateFlag || this.value === this.target) return;
      if (Math.abs(this.value - this.target) < 0.05) {
        this.value = this.target;
      } else if (this.smoothTime > 0) {
        this.elapsed = clamp(this.elapsed + dt, 0, this.smoothTime);
        this.value = this.from + (this.target - this.from) * this.elapsed / this.smoothTime;
      } else {
        this.value = this.target;
        this.elapsed = 0;
      }
    }

    updateRelations(dt) {
      for (const rel of this.relations) {
        const d = rel.data;
        let v;
        let enable = false;
        if (d.type === REL.DRAG_X) {
          v = this.dragX ?? d.start ?? this.start;
          enable = true;
        } else if (d.type === REL.DRAG_Y) {
          v = this.dragY ?? d.start ?? this.start;
          enable = true;
        } else if (d.type === REL.ACTION_INDEX) {
          v = list(d.relation_value)[this.listIndex - 1] || 0;
          enable = true;
        } else if (d.type === REL.IDLE) {
          if (this.loadStep && this.idle === d.idle) enable = true;
          if (this.playing) {
            if (this.playName === this.at.action) this.relationActive = true;
          } else {
            this.relationActive = false;
            this.relationTime = null;
          }
          if (!enable && this.relationActive && this.idle === d.idle) {
            if (!this.relationTime) this.relationTime = now() + (d.time || 0);
            if (this.relationTime <= now()) enable = true;
          }
        } else {
          v = this.target;
        }
        let out;
        let velocity = 0;
        if (d.target != null) {
          out = d.target;
        } else if (v === undefined) {
          continue;
        } else {
          const goal = this.fix(v, d.range || this.range, this.abs, d.drag_direct !== undefined ? d.drag_direct : this.direct);
          const current = rel.value ?? this.start;
          if (Math.abs(goal - current) <= 0.01) out = goal;
          else [out, velocity] = smoothDamp(current, goal, rel.velocity || 0, d.smooth ? d.smooth / 1000 : this.smooth, dt);
        }
        rel.value = out;
        rel.velocity = velocity;
        rel.enable = enable;
      }
    }

    checkReset(dt) {
      if (this.active || this.toStart == null) return;
      if (this.toStart > 0) this.toStart -= dt;
      if (this.toStart > 0) return;
      this.setTarget(this.start);
      this.toStart = null;
      if (this.revertReset) {
        this.triggering = false;
        this.revertReset = false;
      }
      this.dragX = this.dragTargetX = this.start;
      this.dragY = this.dragTargetY = this.start;
    }

    triggerAble(dt) {
      if (this.at.type == null) return false;
      if (this.nextTriggerTime - dt >= 0) {
        this.nextTriggerTime -= dt;
        return false;
      }
      return !this.triggering;
    }

    // a tap: pressed and let go within 30 game pixels and half a second
    clicked() {
      const at = this.at;
      if (this.firstActive) {
        if (at.down) return !this.playing || at.focus === 1;
        this.setAble(true);
      } else if (this.firstStop) {
        const near = Math.abs(this.up.x - this.down.x) < 30 && Math.abs(this.up.y - this.down.y) < 30;
        if (!at.down && near && this.upTime - this.downTime < 0.5) {
          if (at.focus === 1 && this.playing) {
            if (this.playName === at.action) this.clickTime = now() + 0.1;
          } else if (!this.playing) {
            this.clickTime = now() + 0.1;
          }
        } else {
          this.setAble(false);
        }
      } else if (this.clickTime > 0 && this.clickTime <= now()) {
        this.setAble(false);
        this.clickTime = null;
        return true;
      }
      return false;
    }

    updateTrigger(dt) {
      if (!this.triggerAble(dt)) return;
      const at = this.at;
      const entry = obj(list(at.action_list)[this.listIndex - 1]);
      const time = at.time ?? entry.time;
      const num = at.num ?? entry.num;
      const param = (name) => this.c.parameter(name);
      switch (at.type) {
        case T.TIME:
          if (this.active && num != null && Math.abs(this.value - num) < Math.abs(num) * 0.25) {
            this.triggerTime += dt;
            if (time < this.triggerTime && !this.playing) this.apply();
          }
          break;
        case T.CLICK:
          if (this.clicked()) this.apply(() => this.notice(ON.DRAG_CLICK));
          break;
        case T.CLICK_RANGE:
          if (this.clicked()) {
            const v = param(at.parameter || this.param);
            if (num[0] <= v && v < num[1]) this.apply(() => this.notice(ON.DRAG_CLICK));
          }
          break;
        case T.DOWN:
          if (this.active) {
            this.setAble(true);
            if (time <= now() - this.downTime && !this.playing) {
              this.setAble(false);
              this.apply();
              if (this.listIndex !== 1) this.triggering = false;
              this.setAble(true);
              this.downTime = now();
            }
          } else if (at.last && this.listIndex !== 1) {
            this.listIndex = at.action_list.length;
            this.setAble(false);
            this.apply();
            this.nextTriggerTime = 0;
            this.triggering = false;
          } else {
            this.setAble(false);
          }
          break;
        case T.RELATION_XY:
          if (this.active) {
            const x = this.fix(this.dragX);
            const y = this.fix(this.dragY);
            if (Math.abs(x - num[0]) <= Math.abs(num[0]) * 0.25 && Math.abs(y - num[1]) <= Math.abs(num[1]) * 0.25) {
              this.triggerTime += dt;
              if (time < this.triggerTime && !this.playing) this.apply();
            }
          }
          break;
        case T.RELATION_IDLE:
          for (const fit of list(at.const_fit)) if (this.idle === fit.idle && !this.playing) this.setTarget(fit.target);
          break;
        case T.CLICK_MANY:
          if (this.clicked()) this.apply();
          break;
        case T.DOWN_TOUCH:
          this.setAble(this.active);
          if (this.active) this.setTarget(this.fix(this.target + dt / (at.delta || 1)));
          break;
        case T.CLICK_PARAMETER:
          if (this.clicked() && Math.abs(num - param(at.parameter)) <= 0.05) this.apply(() => this.notice(ON.DRAG_CLICK));
          break;
        case T.ANIMATION_PLAY: {
          let name = at.trigger_name;
          if (name === 'idle' && at.trigger_index > 0) name += at.trigger_index;
          if (this.stateName === name && this.idle === (at.trigger_index || 0)) {
            let ok = true;
            if (at.parameter_range) {
              const [pname, band] = at.parameter_range;
              const v = param(pname);
              ok = band[0] <= v && v < band[1];
            }
            if (ok && at.trigger_rate <= this.normalTime && !this.animationApplied) {
              this.apply();
              this.triggering = false;
              this.animationApplied = true;
            }
            return;
          }
          this.animationApplied = false;
          break;
        }
        case T.EXTEND_RULE:
          this.extendFlag = true;
          break;
        case T.WITH_PARAMETER_MOVE:
          if (this.playing) break;
          if (num != null && Math.abs(this.value - num) <= Math.abs(num) * 0.1 && !this.moveTrigger) {
            this.moveTrigger = true;
            this.apply();
            break;
          }
          if (this.moveTrigger) {
            this.moveTrigger = false;
            this.value = this.start;
            this.setTarget(this.start);
          }
          this.moveStep = (this.moveStep || 10) - 1;
          if (this.moveStep <= 0) {
            this.moveStep = 10;
            const last = this.moved;
            this.moved = param(at.parameter);
            if (last != null && this.moved !== last) {
              this.setTarget(this.fix(this.target + Math.abs(this.moved - last) * (at.rate || 0)));
            }
          }
          break;
        case T.MOVE_DOWN_UP: {
          const band = list(at.range);
          if (this.active && at.active === 1) {
            if (!this.moveUp && band[0] < this.value && this.value <= band[1]) {
              this.moveUp = true;
              this.apply();
            }
          } else if (this.firstStop && at.active === 0) {
            const v = param(at.parameter);
            if (band[0] < v && v <= band[1]) this.apply();
          } else if (!this.active && this.moveUp) {
            this.moveUp = false;
          }
          break;
        }
        default:
      }
    }

    // type 12: while a parameter is in a range, some actions are allowed or refused
    extendRule(action) {
      if (!this.extendFlag) return [false, false];
      const v = this.c.dragParameter(this.at.parameter);
      const band = list(this.at.num);
      if (!(band[0] < v && v <= band[1])) return [false, false];
      return [list(this.ata.ignore).includes(action), list(this.ata.enable).includes(action)];
    }

    // ---- kept between visits, like the game's PlayerPrefs ----
    save() {
      const s = this.c.saved;
      if (this.revert === -1 && this.saveFlag) s.d[this.id] = this.target;
      if (this.at.type === T.CLICK_MANY) s.i[this.id] = this.listIndex;
      if (this.relationFlag) s.r[this.id] = [this.dragX, this.dragY];
      this.c.store();
    }

    load() {
      const s = this.c.saved;
      if (this.revert === -1 && this.saveFlag) {
        const v = s.d[this.id];
        if (v != null) {
          this.value = v;
          this.setTarget(v);
        }
        if (v === this.start) this.clearRelations();
      }
      if (this.at.type === T.CLICK_MANY) this.listIndex = s.i[this.id] || 1;
      if (this.relationFlag) [this.dragX, this.dragY] = s.r[this.id] || [this.start, this.start];
      this.loadStep = true;
    }

    clearRelations() {
      for (const rel of this.relations) {
        if (rel.data.type === REL.DRAG_X || rel.data.type === REL.DRAG_Y) {
          rel.value = rel.data.start ?? this.start;
          rel.enable = true;
        }
      }
      this.dragX = this.dragY = this.start;
    }

    clear() {
      this.listIndex = 1;
      this.delay = 0;
      this.toStart = null;
      this.value = this.start;
      this.setTarget(this.start);
      this.dragX = this.dragY = this.dragTargetX = this.dragTargetY = this.start;
      this.clearRelations();
    }
  }

  // ---------- the character: motions, idle states and the rules around them ----------
  class Character {
    constructor(model, opts) {
      this.model = model;
      this.im = model.internalModel;
      this.core = this.im.coreModel;
      this.mm = this.im.motionManager;
      this.name = opts.name;
      this.hx = !!opts.hx;
      this.onChange = opts.onChange || (() => {});
      const config = opts.config || {};
      this.groups = new Set(Object.keys(this.mm.definitions || {}));
      this.paramIds = new Set(this.core.getModel().parameters.ids);
      this.drawableIds = this.core.getModel().drawables.ids;
      this.idleIndex = 0;
      this.isPlaying = false;
      this.playName = '';
      this.ignoreReact = false;
      this.enable = [];
      this.ignore = [];
      this.ableFlag = false;
      this.tempEnable = null;
      this.mouse = { x: 0, y: 0 };
      this.pressed = false;
      this.pressedOn = '';
      this.lastEvent = now();
      this.overrides = new Map();          // parameter -> {value, mode, on}
      this.focus = { x: 0, y: 0 };
      this.stateName = '';
      this.stateStart = now();
      this.stateLength = 1;
      try {
        this.saved = Object.assign({ d: {}, i: {}, r: {} }, JSON.parse(localStorage.getItem(this.storeKey()) || '{}'));
      } catch (error) {
        this.saved = { d: {}, i: {}, r: {} };
      }

      // l2d_drag_rate and l2d_para_range: how far the ship turns towards the finger
      const rate = list(config.rate);
      this.rate = { x: rate[0] ?? 1, y: rate[1] ?? 1 };
      this.lookRange = Object.assign({
        ParamAngleX: [-30, 30], ParamAngleY: [-30, 30], ParamAngleZ: [-30, 30], ParamBodyAngleX: [-10, 10],
        ParamEyeBallX: [-1, 1], ParamEyeBallY: [-1, 1],
      }, obj(config.range));
      this.ignoreDrag = config.ignoreDrag === 1;

      this.drags = [];
      this.dragParts = [...TOUCH_PARTS];
      for (const row of list(config.rows)) {
        const drag = new Drag(row, this);
        if (this.paramIds.has(drag.param)) this.register(drag.param, drag.start, drag.mode);
        for (const data of list(obj(row.relation_parameter).list)) {
          if (!this.paramIds.has(data.name)) continue;
          drag.relations.push({ name: data.name, data, value: undefined, velocity: 0, enable: false });
          this.register(data.name, data.start ?? drag.start ?? 0, data.mode || drag.mode);
        }
        this.drags.push(drag);
        if (drag.part && !this.dragParts.includes(drag.part)) this.dragParts.push(drag.part);
      }
      this.register('Paramring', 0, 1);
      this.register('l2d_hx', this.hx ? 1 : 0, 1);

      // the drags' parameters go on top of the motions (Override) or are added to them
      this.im.on('afterMotionUpdate', () => this.applyParameters(1));
      this.im.on('beforeModelUpdate', () => this.applyParameters(2));
      this.im.updateFocus = () => this.applyFocus();
      this.mm.on('motionStart', (group, index) => this.onMotionStart(group, index));
      this.mm.on('motionFinish', () => this.onMotionFinish());

      this.load();
    }

    storeKey() { return 'l2d:' + this.name; }

    store() {
      try {
        localStorage.setItem(this.storeKey(), JSON.stringify(this.saved));
      } catch (error) {
        // private browsing: the state is simply not kept
      }
    }

    register(name, value, mode) {
      if (!this.paramIds.has(name)) return;
      this.overrides.set(name, { value, mode: mode || 1, on: true });
    }

    applyParameters(pass) {
      for (const [name, p] of this.overrides) {
        if (!p.on) continue;
        if (pass === 1 && p.mode === 1) this.core.setParameterValueById(name, p.value);
        else if (pass === 2 && p.mode === 2) this.core.addParameterValueById(name, p.value);
        else if (pass === 2 && p.mode === 3) this.core.multiplyParameterValueById(name, p.value);
      }
    }

    applyFocus() {
      const fc = this.im.focusController;
      const x = fc.x;
      const y = fc.y;
      const along = (v, [lo, hi]) => (v >= 0 ? v * hi : -v * lo);
      const add = (id, v) => { if (this.paramIds.has(id)) this.core.addParameterValueById(id, v); };
      const r = this.lookRange;
      add('ParamAngleX', along(x, r.ParamAngleX));
      add('ParamAngleY', along(y, r.ParamAngleY));
      add('ParamAngleZ', x * y * -Math.max(Math.abs(r.ParamAngleZ[0]), Math.abs(r.ParamAngleZ[1])));
      add('ParamBodyAngleX', along(x, r.ParamBodyAngleX));
      if (r.ParamBodyAngleY) add('ParamBodyAngleY', along(y, r.ParamBodyAngleY));
      add('ParamEyeBallX', along(x, r.ParamEyeBallX));
      add('ParamEyeBallY', along(y, r.ParamEyeBallY));
    }

    parameter(name) {
      return this.paramIds.has(name) ? this.core.getParameterValueById(name) : 0;
    }

    dragParameter(name) {
      let v = 0;
      for (const drag of this.drags) if (drag.param === name) v = drag.value;
      return v;
    }

    // ---- motions ----
    canPlay(action) {
      if (!action) return false;
      if (action === 'idle') return true;
      for (const drag of this.drags) {
        const [refuse, allow] = drag.extendRule(action);
        if (refuse) return false;
        if (allow) return true;
      }
      if (this.enable.length && !this.enable.includes(action)) return false;
      if (this.ignore.length && this.ignore.includes(action)) return false;
      return true;
    }

    hasAction(action) {
      return this.groups.has(action);
    }

    play(action, focus = false) {
      if (!this.canPlay(action)) return false;
      if (!this.hasAction(action) && action.startsWith('main_')) action = 'main_3';
      if (this.isPlaying && !focus) return false;
      if (action === 'idle') {
        this.isPlaying = false;
        this.playIdle();
        this.setPlaying(false);
        return true;
      }
      if (!this.hasAction(action)) return false;
      if (this.ignoreDrag) for (const drag of this.drags) drag.stopDrag();
      this.playName = action;
      this.setPlaying(true);
      this.mm.startMotion(action, 0, focus ? PRIORITY.FORCE : PRIORITY.NORMAL).then((started) => {
        if (!started && this.playName === action && this.isPlaying) this.setPlaying(false);
      });
      return true;
    }

    playIdle() {
      const group = this.hasAction(idleGroup(this.idleIndex)) ? idleGroup(this.idleIndex) : 'idle';
      this.mm.groups.idle = group;
      if (this.isPlaying) return;               // the idle follows when the action ends
      this.mm.stopAllMotions();
      this.mm.startMotion(group, 0, PRIORITY.IDLE);
    }

    onMotionStart(group, index) {
      this.stateName = group;
      this.stateStart = now();
      const motion = (this.mm.motionGroups[group] || [])[index];
      const length = motion && (motion._loopDurationSeconds || (motion.getDuration && motion.getDuration()));
      this.stateLength = length > 0 ? length : 1;
    }

    onMotionFinish() {
      if (!this.isPlaying || this.mm.state.currentGroup !== this.playName) return;
      this.setPlaying(false);
      this.lastEvent = now();
    }

    setPlaying(playing) {
      this.isPlaying = playing;
      this.updateDragsState();
      this.onChange();
    }

    changeIdle(index) {
      const changed = this.idleIndex !== index;
      this.idleIndex = index;
      if (changed) this.playIdle();
      this.notice(ON.CHANGE_IDLE, { idle: index, idle_change: changed });
      this.updateDragsState();
      this.onChange();
    }

    setReact(ignore) {
      this.ignoreReact = ignore;
      this.updateDragsState();
    }

    updateDragsState() {
      const s = { idleIndex: this.idleIndex, isPlaying: this.isPlaying, ignoreReact: this.ignoreReact, actionName: this.playName };
      for (const drag of this.drags) drag.updateState(s);
    }

    notice(type, data) {
      if (!NOTICES.has(type)) return;
      for (const drag of this.drags) drag.onListener(type, data);
    }

    setAble(flag) {
      if (this.ableFlag === flag) return;
      this.ableFlag = flag;
      if (flag) {
        this.tempEnable = this.enable;
        this.enable = ['none action apply'];
      } else {
        this.enable = this.tempEnable || [];
      }
    }

    // EVENT_ACTION_APPLY of live2d.lua
    onApply(e) {
      let action = e.action;
      const empty = !action;
      const active = e.activeData || {};
      if (e.react != null) this.setReact(!!e.react);
      if (active.idle_focus === 1 && empty) {
        action = 'idle';
        this.changeIdle(typeof active.idle === 'number' ? active.idle : 0);
      }
      if (this.play(action, e.focus)) {
        this.notice(ON.PLAY, { action });
        this.applyActiveData(e);
      } else if (empty) {
        this.applyActiveData(e);
      }
      if (active.idle_focus === 1 || action === 'idle') this.setPlaying(false);
      if (e.callback) e.callback();
      this.lastEvent = now();
    }

    applyActiveData(e) {
      const a = e.activeData || {};
      const idle = a.idle ?? e.idle;
      if (Array.isArray(a.enable)) {
        this.setEnable(a.enable);
      } else {
        for (const [i, names] of list(a.idle_enable)) if (i === idle) this.setEnable(names);
      }
      if (Array.isArray(a.ignore)) {
        this.ignore = a.ignore;
      } else {
        for (const [i, names] of list(a.idle_ignore)) if (i === idle) this.ignore = names;
      }
      if (idle != null) this.saveActionId = e.id;
      if (idle != null) {
        let next = null;
        if (typeof idle === 'number' && idle >= 0) {
          next = idle;
        } else if (Array.isArray(idle)) {
          const options = idle.filter((i) => i !== this.idleIndex || a.repeatFlag);
          if (options.length) next = pick(options);
        }
        if (next !== null) this.changeIdle(next);
        this.saveState();
      }
      this.onChange();
    }

    // the whitelist; while a region is pressed it holds a name no action has
    setEnable(names) {
      if (this.ableFlag) this.tempEnable = names;
      else this.enable = names;
    }

    // ---- kept between visits ----
    saveState() {
      this.saved.idle = this.idleIndex;
      this.saved.action = this.idleIndex === 0 ? 0 : this.saveActionId || 0;
      this.store();
    }

    load() {
      const idle = this.saved.idle || 0;
      if (idle) this.changeIdle(idle);
      this.saveActionId = this.saved.action || 0;
      const drag = this.drags.find((d) => d.id === this.saveActionId);
      if (drag) {
        const a = drag.ata;
        const index = this.saved.i[drag.id] || 1;
        const pickFor = (key, idleKey) => {
          for (const [i, names] of list(a[idleKey])) if (i === idle) return names;
          const step = list(a.active_list)[index - 1];
          if (step) return list(step[key]);
          return list(a[key]);
        };
        this.enable = pickFor('enable', 'idle_enable');
        this.ignore = pickFor('ignore', 'idle_ignore');
      }
      for (const d of this.drags) d.load();
    }

    reset() {
      this.saved = { d: {}, i: {}, r: {} };
      this.store();
      this.enable = [];
      this.ignore = [];
      this.tempEnable = null;
      this.ableFlag = false;
      this.saveActionId = 0;
      for (const drag of this.drags) {
        drag.active = false;
        drag.able = false;
        drag.triggering = false;
        drag.clear();
      }
      this.setReact(false);
      this.isPlaying = false;
      this.idleIndex = -1;           // so that changeIdle starts the idle motion again
      this.changeIdle(0);
    }

    // ---- the pointer, in game pixels (y up) and in the model's pixels ----
    hit(names, x, y) {
      const d = this.core.getModel().drawables;
      let best = '';
      let order = -Infinity;
      for (const name of names) {
        const i = this.drawableIds.indexOf(name);
        if (i < 0 || !(d.dynamicFlags[i] & 1) || d.opacities[i] <= 0 || d.renderOrders[i] <= order) continue;
        const v = this.im.getDrawableVertices(i);
        const tri = d.indices[i];
        for (let k = 0; k + 2 < tri.length; k += 3) {
          const ax = v[tri[k] * 2]; const ay = v[tri[k] * 2 + 1];
          const bx = v[tri[k + 1] * 2]; const by = v[tri[k + 1] * 2 + 1];
          const cx = v[tri[k + 2] * 2]; const cy = v[tri[k + 2] * 2 + 1];
          const d1 = (x - bx) * (ay - by) - (ax - bx) * (y - by);
          const d2 = (x - cx) * (by - cy) - (bx - cx) * (y - cy);
          const d3 = (x - ax) * (cy - ay) - (cx - ax) * (y - ay);
          if (!((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0))) {
            best = name;
            order = d.renderOrders[i];
            break;
          }
        }
      }
      return best;
    }

    pointerDown(game, model) {
      this.mouse = game;
      this.pressed = true;
      this.pressAt = { ...game, t: now() };
      this.pressedOn = this.hit(this.dragParts, model.x, model.y);
      if (this.pressedOn) for (const drag of this.drags) if (drag.part === this.pressedOn) drag.startDrag();
    }

    pointerMove(game) {
      this.mouse = game;
    }

    pointerUp(game, model) {
      this.mouse = game;
      this.pressed = false;
      for (const drag of this.drags) drag.stopDrag();
      const tap = this.pressAt && Math.abs(game.x - this.pressAt.x) < 30 && Math.abs(game.y - this.pressAt.y) < 30;
      if (tap) this.onClick(model);
    }

    // mainlive2dpainting.lua OnClick: the head, the body, the special part, or anywhere else
    onClick(model) {
      if (this.ignoreReact) return;
      const part = this.hit(TOUCH_PARTS, model.x, model.y);
      let events;
      if (part === 'TouchHead') events = ['touch_head'];
      else if (part === 'TouchSpecial' && !this.hx) events = ['touch_special'];
      else if (part) events = [...this.mainEvents(), 'touch_body'];
      else events = this.mainEvents();
      this.event(pick(events));
    }

    mainEvents() {
      const events = [];
      for (let i = 1; this.hasAction(`main_${i}`); i++) events.push(`main_${i}`);
      return events.length ? events : ['main_1'];
    }

    event(action) {
      if (!action || this.isPlaying) return false;
      const played = this.play(action);
      if (played) this.lastEvent = now();
      return played;
    }

    // ---- every frame ----
    update(dt, look) {
      // where the ship looks: towards the finger while it is pressed, ahead otherwise
      const fc = this.im.focusController;
      if (this.pressed && !this.ignoreReact && look) fc.focus(clamp(look.x * this.rate.x, -1, 1), clamp(look.y * this.rate.y, -1, 1));
      else fc.focus(0, 0);
      const info = {
        reactPos: { x: fc.x, y: fc.y },
        normalTime: (now() - this.stateStart) / this.stateLength,
        stateName: this.stateName,
      };
      let ignore = false;
      for (const drag of this.drags) {
        drag.step(info, dt);
        if (((drag.value !== drag.target || drag.toStart > 0) || drag.active) && drag.ignoreReact) ignore = true;
        else if (drag.reactFlag) ignore = true;
        const p = this.overrides.get(drag.param);
        if (p) {
          p.on = drag.comOn;
          if (drag.updateFlag) p.value = drag.value;
        }
        for (const rel of drag.relations) {
          const q = this.overrides.get(rel.name);
          if (q && rel.enable && rel.value !== undefined) q.value = rel.value;
        }
      }
      if (ignore !== this.ignoreReact) {
        if (ignore) this.setReact(true);
        else if (!this.pressed && !this.isPlaying) this.setReact(false);
      }
      // the game says something after half a minute without a tap
      if (!this.pressed && !this.isPlaying && now() - this.lastEvent > AUTO_EVENT) {
        this.lastEvent = now();
        if (!this.ignoreReact) this.event(pick(this.mainEvents()));
      }
    }
  }

  // ---------- loading and the stage ----------
  let app = null;
  let current = null;              // {model, char, urls}

  function hostsFor(info) {
    return [
      `https://cdn.jsdelivr.net/gh/${info.repo}@${info.tag}/live2dv3/assets/`,
      `https://cdn.jsdelivr.net/gh/${info.repo}@${info.commit}/live2dv3/assets/`,
      `https://raw.githubusercontent.com/${info.repo}/${info.tag}/live2dv3/assets/`,
    ];
  }

  // jsDelivr sometimes answers 403 for a file of a large repository; the same file pinned
  // to the commit, or from GitHub itself, then works
  async function get(hosts, path, signal) {
    let last = null;
    for (const host of hosts) {
      try {
        const response = await fetch(host + path, { signal });
        if (response.ok) return response;
        last = new Error(`HTTP ${response.status}`);
      } catch (error) {
        if (signal && signal.aborted) throw error;
        last = error;
      }
    }
    throw last;
  }

  let patched = false;
  function patchLoader() {
    if (patched) return;
    patched = true;
    const L = PIXI.live2d;
    // texture blob: URLs must stay as they are
    const resolve = L.Cubism4ModelSettings.prototype.resolveURL;
    L.Cubism4ModelSettings.prototype.resolveURL = function (path) {
      return path.startsWith('blob:') ? path : resolve.call(this, path);
    };
    L.Live2DLoader.middlewares = [async (context) => {
      const url = context.settings ? context.settings.resolveURL(context.url) : context.url;
      const job = current && current.pending;
      const hosts = job ? job.hosts : [];
      const host = hosts.find((h) => url.startsWith(h));
      const response = host ? await get(hosts, url.slice(host.length), job.signal) : await fetch(url);
      context.result = context.type === 'json' ? await response.json() : await response.arrayBuffer();
    }];
  }

  function ensureApp(canvas) {
    if (app && app.view === canvas) return app;
    app = new PIXI.Application({
      view: canvas, resizeTo: canvas.parentElement, backgroundAlpha: 0, antialias: true, autoDensity: true,
      resolution: Math.min(window.devicePixelRatio || 1, 2),
    });
    return app;
  }

  function fit(model) {
    const view = app.screen;
    const w = model.internalModel.originalWidth;
    const h = model.internalModel.originalHeight;
    const scale = Math.min(view.width / w, view.height / h) * 0.96;
    model.scale.set(scale * current.zoom);
    model.x = view.width / 2 + current.pan.x;
    model.y = view.height / 2 + current.pan.y;
  }

  function unload() {
    if (!current) return;
    if (current.pending) current.pending.abort.abort();
    if (current.model) {
      app.stage.removeChild(current.model);
      app.ticker.remove(current.tick);
      current.model.destroy({ children: true, texture: true, baseTexture: true });
    }
    for (const url of current.urls) URL.revokeObjectURL(url);
    current = null;
  }

  // open a model: {canvas, info: index.live2d, name, hx, config, onProgress, onChange}
  async function open(options) {
    patchLoader();
    ensureApp(options.canvas);
    unload();
    const abort = new AbortController();
    const hosts = hostsFor(options.info);
    const job = { hosts, signal: abort.signal, abort };
    const me = { urls: [], pending: job, zoom: 1, pan: { x: 0, y: 0 } };
    current = me;
    const name = options.name;
    const base = `${name}/`;
    const settings = await (await get(hosts, `${base}${name}.model3.json`, abort.signal)).json();
    const refs = settings.FileReferences;
    let done = 0;
    const files = refs.Textures.length + 1;
    const progress = () => options.onProgress && options.onProgress(++done / (files + 1));
    refs.Textures = await Promise.all(refs.Textures.map(async (path) => {
      const blob = await (await get(hosts, base + path, abort.signal)).blob();
      progress();
      const url = URL.createObjectURL(blob);
      me.urls.push(url);
      return url;
    }));
    settings.url = hosts[0] + base + name + '.model3.json';
    if (current !== me) throw new DOMException('replaced', 'AbortError');
    const model = await PIXI.live2d.Live2DModel.from(settings, {
      autoHitTest: false, autoFocus: false, motionPreload: PIXI.live2d.MotionPreloadStrategy.ALL, ticker: app.ticker,
    });
    progress();
    if (current !== me) {
      model.destroy({ children: true, texture: true, baseTexture: true });
      throw new DOMException('replaced', 'AbortError');
    }
    me.pending = null;
    me.model = model;
    model.anchor.set(0.5, 0.5);
    app.stage.addChild(model);
    fit(model);
    const char = new Character(model, { name, hx: options.hx, config: options.config, onChange: options.onChange });
    me.char = char;
    me.tick = () => char.update(app.ticker.deltaMS / 1000, me.look);
    app.ticker.add(me.tick);
    char.playIdle();
    setTimeout(() => { if (current === me) char.event('login'); }, 400);
    return api(me);
  }

  // what app.js can do with an open model
  function api(me) {
    const canvas = app.view;
    const char = me.char;
    const model = me.model;
    const points = new Map();      // pointerId -> {x, y}
    let pinch = null;
    const toGame = (e) => {
      const box = canvas.getBoundingClientRect();
      const k = GAME_HEIGHT / box.height;
      return { x: (e.clientX - box.left) * k, y: (box.height - (e.clientY - box.top)) * k };
    };
    const toModel = (e) => {
      const box = canvas.getBoundingClientRect();
      return model.toModelPosition(new PIXI.Point(e.clientX - box.left, e.clientY - box.top));
    };
    // where the finger is from the head, in parts of the screen's height
    const lookAt = (e) => {
      const box = canvas.getBoundingClientRect();
      const head = char.drawableIds.indexOf('TouchHead');
      let hx = box.width / 2;
      let hy = box.height / 3;
      if (head >= 0) {
        const v = char.im.getDrawableVertices(head);
        let sx = 0; let sy = 0;
        for (let k = 0; k < v.length; k += 2) { sx += v[k]; sy += v[k + 1]; }
        const p = model.toGlobal(new PIXI.Point(sx / (v.length / 2), sy / (v.length / 2)));
        if (p.x > 0 && p.x < box.width && p.y > 0 && p.y < box.height) { hx = p.x; hy = p.y; }
      }
      return { x: (e.clientX - box.left - hx) / (box.height * 0.4), y: -(e.clientY - box.top - hy) / (box.height * 0.4) };
    };
    const down = (e) => {
      if (e.button > 0) return;
      canvas.setPointerCapture(e.pointerId);
      points.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (points.size === 2) {              // two fingers: zoom and move instead
        char.pointerUp(char.mouse, { x: NaN, y: NaN });
        char.pressAt = null;
        const [a, b] = [...points.values()];
        pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), zoom: me.zoom, mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, pan: { ...me.pan } };
        return;
      }
      if (points.size > 2) return;
      me.look = lookAt(e);
      char.pointerDown(toGame(e), toModel(e));
    };
    const move = (e) => {
      if (!points.has(e.pointerId)) return;
      points.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pinch) {
        const [a, b] = [...points.values()];
        me.zoom = clamp(pinch.zoom * Math.hypot(a.x - b.x, a.y - b.y) / pinch.d, 1, 6);
        me.pan = { x: pinch.pan.x + (a.x + b.x) / 2 - pinch.mid.x, y: pinch.pan.y + (a.y + b.y) / 2 - pinch.mid.y };
        fit(model);
        return;
      }
      me.look = lookAt(e);
      char.pointerMove(toGame(e));
    };
    const up = (e) => {
      if (!points.has(e.pointerId)) return;
      points.delete(e.pointerId);
      if (pinch) {
        if (!points.size) pinch = null;
        return;
      }
      char.pointerUp(toGame(e), toModel(e));
    };
    // the wheel zooms towards the pointer
    const wheel = (e) => {
      e.preventDefault();
      const box = canvas.getBoundingClientRect();
      const zoom = clamp(me.zoom * Math.exp(-e.deltaY * 0.0015), 1, 6);
      const px = e.clientX - box.left - app.screen.width / 2 - me.pan.x;
      const py = e.clientY - box.top - app.screen.height / 2 - me.pan.y;
      me.pan.x -= px * (zoom / me.zoom - 1);
      me.pan.y -= py * (zoom / me.zoom - 1);
      me.zoom = zoom;
      if (zoom === 1) me.pan = { x: 0, y: 0 };
      fit(model);
    };
    const resize = () => requestAnimationFrame(() => { if (me.model) fit(model); });
    canvas.addEventListener('pointerdown', down);
    canvas.addEventListener('pointermove', move);
    canvas.addEventListener('pointerup', up);
    canvas.addEventListener('pointercancel', up);
    canvas.addEventListener('wheel', wheel, { passive: false });
    window.addEventListener('resize', resize);
    return {
      motions: [...char.groups],
      _char: char,             // for tests
      can: (action) => char.canPlay(action) && char.hasAction(action),
      play: (action) => char.play(action, true),
      get playing() { return char.isPlaying ? char.playName : ''; },
      get idle() { return char.idleIndex; },
      get zoomed() { return me.zoom > 1; },
      unzoom() { me.zoom = 1; me.pan = { x: 0, y: 0 }; fit(model); },
      reset: () => char.reset(),
      close() {
        canvas.removeEventListener('pointerdown', down);
        canvas.removeEventListener('pointermove', move);
        canvas.removeEventListener('pointerup', up);
        canvas.removeEventListener('pointercancel', up);
        canvas.removeEventListener('wheel', wheel);
        window.removeEventListener('resize', resize);
        if (current === me) unload();
      },
    };
  }

  window.Live2DStage = {
    open,
    cancel() { unload(); },
    pause(on) { if (app) { if (on) app.ticker.stop(); else app.ticker.start(); } },
  };
})();
