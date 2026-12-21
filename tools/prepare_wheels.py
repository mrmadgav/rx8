import bpy
from mathutils import Vector

MODEL = r'C:\Users\Евгений\Documents\GitHub\rx8\public\mazda_rx8\sceneUpdated_withWheels and front rims QUALITY.gltf'
OUTPUT = r'C:\Users\Евгений\Documents\GitHub\rx8\public\mazda_rx8\rx8_simulator.gltf'


def material_names(obj):
    return {material.name for material in obj.data.materials if material}


def world_center(obj):
    points = [obj.matrix_world @ Vector(corner) for corner in obj.bound_box]
    return sum(points, Vector()) / len(points)


bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=MODEL)

# Split tire/rim meshes into separate disconnected components.
for obj in list(bpy.context.scene.objects):
    if obj.type != 'MESH' or not material_names(obj).intersection({'rubber', 'metal.001'}):
        continue
    bpy.ops.object.select_all(action='DESELECT')
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.mesh.separate(type='LOOSE')
    bpy.ops.object.mode_set(mode='OBJECT')

wheel_parts = [
    obj for obj in bpy.context.scene.objects
    if obj.type == 'MESH' and material_names(obj).intersection({'rubber', 'metal.001'})
]

# Cluster tire and rim components by their world-space centers.
clusters = []
for obj in wheel_parts:
    center = world_center(obj)
    target = min(clusters, key=lambda item: (item['center'] - center).length, default=None)
    if target is None or (target['center'] - center).length > 65:
        target = {'center': center.copy(), 'objects': []}
        clusters.append(target)
    target['objects'].append(obj)
    target['center'] = sum((world_center(item) for item in target['objects']), Vector()) / len(target['objects'])

if len(clusters) != 4:
    raise RuntimeError(f'Expected 4 wheel clusters, found {len(clusters)}')

clusters.sort(key=lambda item: (item['center'].y, item['center'].x))
for index, cluster in enumerate(clusters):
    front = cluster['center'].y > 0
    side = 'left' if cluster['center'].x < 0 else 'right'
    pivot = bpy.data.objects.new(f'wheel_{"front" if front else "rear"}_{side}', None)
    bpy.context.collection.objects.link(pivot)
    pivot.empty_display_type = 'CIRCLE'
    pivot.empty_display_size = 35
    pivot.location = cluster['center']
    for obj in cluster['objects']:
        world_matrix = obj.matrix_world.copy()
        obj.parent = pivot
        obj.matrix_world = world_matrix
    print(f'WHEEL {index}: {pivot.name} center={tuple(round(value, 3) for value in pivot.location)} parts={[obj.name for obj in cluster["objects"]]}')

for obj in list(bpy.context.scene.objects):
    if obj.type in {'CAMERA', 'LIGHT'}:
        bpy.data.objects.remove(obj, do_unlink=True)

bpy.ops.object.select_all(action='SELECT')
bpy.ops.export_scene.gltf(
    filepath=OUTPUT,
    export_format='GLTF_SEPARATE',
    export_apply=False,
    export_cameras=False,
    export_lights=False,
)
print(f'EXPORTED {OUTPUT}')
