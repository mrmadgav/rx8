import bpy
from mathutils import Vector

MODEL = r'C:\Users\Евгений\Documents\GitHub\rx8\public\mazda_rx8\rx8_simulator.gltf'
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=MODEL)

for name in ['steer_front_left', 'steer_front_right', 'roll_front_left', 'roll_front_right', 'roll_rear_left', 'roll_rear_right']:
    obj = bpy.data.objects.get(name)
    if not obj:
        print('MISSING', name)
        continue
    print(name, 'world', tuple(round(v, 2) for v in obj.matrix_world.translation), 'parent', obj.parent.name if obj.parent else None)
    for child in obj.children:
        corners = [child.matrix_world @ Vector(corner) for corner in child.bound_box] if child.type == 'MESH' else []
        center = sum(corners, Vector()) / 8 if corners else child.matrix_world.translation
        print('  child', child.name, 'world', tuple(round(v, 2) for v in center), 'local', tuple(round(v, 2) for v in child.location))
