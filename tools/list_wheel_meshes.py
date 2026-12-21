import bpy
from mathutils import Vector

MODEL = r'C:\Users\Евгений\Documents\GitHub\rx8\public\mazda_rx8\sceneUpdated_withWheels and front rims QUALITY.gltf'

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=MODEL)

for obj in bpy.context.scene.objects:
    if obj.type != 'MESH' or not obj.name.startswith(('Mesh_26', 'Mesh_20')):
        continue
    corners = [obj.matrix_world @ Vector(corner) for corner in obj.bound_box]
    minimum = [min(c[i] for c in corners) for i in range(3)]
    maximum = [max(c[i] for c in corners) for i in range(3)]
    print(
        f'{obj.name} mats={[m.name for m in obj.data.materials]} '
        f'polys={len(obj.data.polygons)} '
        f'center={[round((minimum[i] + maximum[i]) / 2, 2) for i in range(3)]} '
        f'dims={[round(maximum[i] - minimum[i], 2) for i in range(3)]}'
    )
