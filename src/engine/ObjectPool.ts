/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * High-Performance Zero-Allocation Object Pool
 */

export interface Poolable {
  isActive: boolean;
  reset(): void;
}

export class ObjectPool<T extends Poolable> {
  private pool: T[] = [];
  private activeObjects: T[] = [];
  private factory: () => T;
  private initialSize: number;

  constructor(factory: () => T, initialSize = 30) {
    this.factory = factory;
    this.initialSize = initialSize;
    this.expand(this.initialSize);
  }

  private expand(count: number) {
    for (let i = 0; i < count; i++) {
      const obj = this.factory();
      obj.isActive = false;
      this.pool.push(obj);
    }
  }

  public get(): T {
    let obj: T;
    if (this.pool.length === 0) {
      this.expand(Math.max(10, Math.floor(this.initialSize * 0.5)));
    }
    obj = this.pool.pop()!;
    obj.isActive = true;
    obj.reset();
    this.activeObjects.push(obj);
    return obj;
  }

  public release(obj: T) {
    const index = this.activeObjects.indexOf(obj);
    if (index !== -1) {
      this.activeObjects.splice(index, 1);
      obj.isActive = false;
      // BUGFIX: reset on release so pooled visuals (meshes/groups) are hidden
      // immediately. Without this, released objects kept rendering at their
      // last transform ("ghost" monsters/glitches frozen in the scene).
      obj.reset();
      this.pool.push(obj);
    }
  }

  public releaseAll() {
    while (this.activeObjects.length > 0) {
      const obj = this.activeObjects.pop()!;
      obj.isActive = false;
      // BUGFIX: same as release() - hide visuals instantly on bulk release.
      obj.reset();
      this.pool.push(obj);
    }
  }

  public getActive(): readonly T[] {
    return this.activeObjects;
  }

  public getActiveCount(): number {
    return this.activeObjects.length;
  }
}
