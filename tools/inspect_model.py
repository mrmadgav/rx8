import bpy
from mathutils import Vector

MODEL = r'C:\Users\Евгений\Documents\GitHub\rx8\public\mazda_rx8\sceneUpdated_withWheels and front rims QUALITY.gltf'

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=MODEL)

for obj in bpy.context.scene.objects:
    if obj.type == 'MESH':
        corners = [obj.matrix_world @ Vector(corner) for corner in obj.bound_box]
        minimum = [min(c[index] for c in corners) for index in range(3)]
        maximum = [max(c[index] for c in corners) for index in range(3)]
        print(f'MESH name={obj.name!r} parent={obj.parent.name if obj.parent else None!r} materials={[m.name for m in obj.data.materials]}')
        print(f'  location={tuple(round(v, 3) for v in obj.location)} dimensions={tuple(round(v, 3) for v in obj.dimensions)} bounds={tuple(round(v, 3) for v in minimum)}..{tuple(round(v, 3) for v in maximum)}')
